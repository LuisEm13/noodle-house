import { useEffect, useState, useRef } from "react";
import { Camera, ImagePlus, RotateCcw } from "lucide-react";
import { downloadProof, error, useShop } from "./lib";
import { B } from "./ui";
import "./photo.css";

function requestCamera(facingMode: ConstrainDOMString) {
  return navigator.mediaDevices.getUserMedia({
    video: {
      facingMode,
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
    audio: false,
  });
}

async function jpeg(source: HTMLVideoElement | ImageBitmap, maxEdge: number) {
  const w =
    source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const h =
    source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!w || !h) throw Error("Wait for the camera to focus.");
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("Cannot prepare this photo.");
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const photo = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(Error("Capture failed. Please retake."))),
      "image/jpeg",
      0.88,
    ),
  );
  if (photo.size > 3000000) throw Error("Photo exceeds 3 MB. Please retake.");
  return photo;
}

export function Preview({ photo, alt }: { photo: Blob; alt: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(photo);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [photo]);
  return url ? <img className="proofPhoto" src={url} alt={alt} /> : null;
}

export function PhotoCapture({
  photo,
  setPhoto,
  selfie = false,
}: {
  photo?: Blob;
  setPhoto: (photo?: Blob) => void;
  selfie?: boolean;
}) {
  const [camera, setCamera] = useState(selfie);
  const [fallback, setFallback] = useState(false);
  const [ready, setReady] = useState(false);
  const [processing, setProcessing] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!camera) return;
    let disposed = false;
    let stream: MediaStream | undefined;
    setReady(false);
    async function start() {
      try {
        const media = selfie
          ? await requestCamera({ ideal: "user" })
          : await requestCamera({ exact: "environment" }).catch(
              (err: DOMException) => {
                // Fall back on front-only devices without retrying denied access.
                if (
                  disposed ||
                  !["OverconstrainedError", "NotFoundError"].includes(err.name)
                )
                  throw err;
                return requestCamera({ ideal: "environment" });
              },
            );
        if (disposed || !video.current) {
          media.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = media;
        media.getVideoTracks()[0].onended = () => {
          if (!disposed) {
            setReady(false);
            setCamera(false);
            setFallback(true);
          }
        };
        video.current.srcObject = stream;
        await video.current.play();
        if (!disposed) setFallback(false);
      } catch {
        if (!disposed) {
          setCamera(false);
          setFallback(true);
        }
      }
    }
    void start();
    return () => {
      disposed = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [camera, selfie]);

  const capture = async (file?: File) => {
    setProcessing(true);
    let bitmap: ImageBitmap | undefined;
    try {
      if (file) {
        if (
          !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
          file.size > 20000000
        )
          throw Error("Choose a JPEG, PNG or WebP photo up to 20 MB.");
        bitmap = await createImageBitmap(file);
      }
      const source = bitmap ?? video.current;
      if (!source) throw Error("Camera unavailable.");
      if (!file && video.current && video.current.readyState < 2)
        throw Error("Wait for the camera to start.");
      setPhoto(await jpeg(source, selfie ? 800 : 1800));
      setCamera(false);
    } catch (e) {
      error(e);
    } finally {
      bitmap?.close();
      setProcessing(false);
    }
  };
  return (
    <div className="proofBox">
      <div className="row">
        <strong>{selfie ? "Time-in photo" : "GCash proof photo"}</strong>
        <small>{photo ? "Attached" : "Required"}</small>
      </div>
      {photo ? (
        <>
          <Preview
            photo={photo}
            alt={selfie ? "Time-in photo preview" : "GCash proof preview"}
          />
          <div className="row">
            <B
              type="button"
              variant="outline"
              onClick={() => {
                setPhoto();
                setCamera(true);
              }}
            >
              <RotateCcw />
              Retake
            </B>
            {!selfie && (
              <B type="button" variant="ghost" onClick={() => setPhoto()}>
                Remove photo
              </B>
            )}
          </div>
        </>
      ) : (
        <>
          <p>
            {selfie
              ? "Take a selfie or a sample photo for this demo."
              : "Photograph the payment confirmation. Include the amount and reference. Keep PINs and balances out of frame."}
          </p>
          {camera ? (
            <>
              <video
                ref={video}
                style={selfie ? { transform: "scaleX(-1)" } : undefined}
                autoPlay
                muted
                playsInline
                onPlaying={() => setReady(true)}
                aria-label="Camera preview"
              />
              <div className="row">
                <B
                  type="button"
                  variant="outline"
                  onClick={() => setCamera(false)}
                >
                  {selfie ? "Stop camera" : "Cancel"}
                </B>
                <B
                  type="button"
                  disabled={!ready || processing}
                  onClick={() => void capture()}
                >
                  <Camera />
                  Take photo
                </B>
              </div>
            </>
          ) : (
            <>
              {fallback && (
                <p role="status">
                  {selfie
                    ? "Camera access is required to time in. Allow access and retry."
                    : "Camera unavailable. Allow camera access or attach a photo from this device."}
                </p>
              )}
              <div className="flex gap-2 flex-wrap">
                <B
                  type="button"
                  className="flex-1"
                  variant="outline"
                  disabled={processing}
                  onClick={() => setCamera(true)}
                >
                  <Camera />
                  {fallback ? "Retry camera" : "Open camera"}
                </B>
                {!selfie && fallback && (
                  <B
                    type="button"
                    className="flex-1"
                    variant="outline"
                    disabled={processing}
                    onClick={() => picker.current?.click()}
                  >
                    <ImagePlus />
                    Attach photo
                  </B>
                )}
              </div>
              {!selfie && (
                <input
                  ref={picker}
                  style={{ display: "none" }}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  aria-label="GCash proof file"
                  capture="environment"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void capture(file);
                  }}
                />
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export function ProofViewer({ path }: { path: string }) {
  const { db } = useShop();
  const [photo, setPhoto] = useState<Blob>();
  const [busy, wait] = useState(false);
  async function toggle() {
    if (photo) {
      setPhoto(undefined);
      return;
    }
    wait(true);
    try {
      setPhoto(await downloadProof(db.me.id, path));
    } catch (e) {
      error(e);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="noPrint">
      <B
        type="button"
        size="sm"
        variant="outline"
        className="mt-2"
        onClick={toggle}
        disabled={busy}
      >
        <Camera />
        {busy ? "Loading…" : photo ? "Hide proof" : "View GCash proof"}
      </B>
      {photo && <Preview photo={photo} alt="Saved GCash proof" />}
    </div>
  );
}
