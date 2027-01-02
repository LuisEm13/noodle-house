import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { setup, request, read } from "../local/database.mjs";

test("Demo time-in requires a valid, private photo and saves it with the punch", async (t) => {
  const db = await setup();
  t.after(() => db.close());
  await db.exec(read("local/roster.sql"));
  const jpeg = async (width) =>
    (
      await sharp("public/dish-0.webp").resize(width).jpeg().toBuffer()
    ).toString("base64");
  const timeInPhoto = await jpeg(64);
  const role = "cashier@demo.local";
  const punch = { role, command: { op: "clock_in" }, key: crypto.randomUUID() };
  await assert.rejects(request(db, punch), /Take a photo/);
  await assert.rejects(
    request(db, { ...punch, timeInPhoto: "abc" }),
    /Invalid proof/,
  );
  await assert.rejects(
    request(db, { ...punch, role: "rina@demo.local", timeInPhoto }),
    /No assigned/,
  );
  assert.equal((await db.query("select * from nh.attendance")).rows.length, 0);
  // Even a storage failure must leave the employee able to retry.
  await db.exec(
    "alter table nh.time_in_photos add constraint blocked check(false)",
  );
  await assert.rejects(request(db, { ...punch, timeInPhoto }), /blocked/);
  assert.equal((await db.query("select * from nh.attendance")).rows.length, 0);
  await db.exec("alter table nh.time_in_photos drop constraint blocked");
  const attendancePhotoId = await request(db, { ...punch, timeInPhoto });
  assert.equal(
    await request(db, { ...punch, timeInPhoto: await jpeg(32) }),
    attendancePhotoId,
  );
  for (const viewer of [role, "Owner", "Manager"]) {
    assert.equal(
      await request(db, { role: viewer, attendancePhotoId }),
      timeInPhoto,
    );
    const data = await request(db, { role: viewer });
    assert.equal(
      data.attendance.find((a) => a.id === attendancePhotoId).hasPhoto,
      true,
    );
    assert.ok(!JSON.stringify(data).includes(timeInPhoto));
  }
  await assert.rejects(
    request(db, { role: "kitchen@demo.local", attendancePhotoId }),
    /unavailable/,
  );
  assert.equal(
    (await db.query("select * from storage.objects")).rows.length,
    0,
  );
});
