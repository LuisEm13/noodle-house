// Database operations shared by the development server and the isolated browser demo.
// The demo uses the same access policies as hosted Storage, with local bytes
// in place of the managed object service. Never run this shim on Supabase.
export const localStorageSchema = `
 create schema storage;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
 create table storage.objects(
   id uuid primary key default gen_random_uuid(),name text,bucket_id text references storage.buckets,
   owner_id text,metadata jsonb,content bytea,unique(bucket_id,name)
 );
 grant usage on schema storage to authenticated;
 grant select,insert on storage.objects to authenticated;
 alter table storage.objects enable row level security;`;

export async function createExample(tx, migrations) {
  await tx.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email text);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
  await tx.exec(localStorageSchema);
  for (const sql of migrations) await tx.exec(sql);
  for (const [role, name, account] of [
    ["Owner", "Maria Santos", "owner"],
    ["Manager", "Marco Reyes", "manager"],
    ["Staff", "Ana Cruz", "cashier"],
    ["Staff", "Leo Tan", "kitchen"],
    ["Staff", "Rina Ramos", "rina"],
    ["Staff", "Luis Diaz", "luis"],
    ["Trainee", "Nina Lim", "nina"],
  ]) {
    const id = crypto.randomUUID(),
      email = account + "@demo.local";
    await tx.query("insert into auth.users values($1,$2)", [id, email]);
    await tx.query(
      "insert into nh.staff(id,name,role,email) values($1,$2,$3,$4)",
      [id, name, role, email],
    );
  }
}
export async function user(db, account) {
  const result = await db.query(
    "select id from nh.staff where active and (role::text=$1 or id::text=$1 or email=$1) order by name limit 1",
    [account],
  );
  if (!result.rows.length) throw Error("Choose an active demo employee.");
  return result.rows[0].id;
}
export async function storeProof(db, id, { photo, path }, validatePhoto) {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [id]);
    await tx.exec("set local role authenticated");
    if (photo !== undefined) {
      const bytes = await validatePhoto(photo);
      const filename = crypto.randomUUID() + ".jpg";
      await tx.query(
        `insert into storage.objects(bucket_id,name,owner_id,metadata,content)
           values('nh-gcash-proofs',$1,$2,$3,$4)`,
        [
          filename,
          id,
          JSON.stringify({ mimetype: "image/jpeg", size: bytes.length }),
          bytes,
        ],
      );
      return filename;
    }
    const row = (
      await tx.query(
        "select replace(encode(content,'base64'),chr(10),'') as photo from storage.objects where bucket_id='nh-gcash-proofs' and name=$1",
        [path],
      )
    ).rows[0];
    if (!row) throw Error("Proof photo unavailable");
    return row.photo;
  });
}
export async function call(
  db,
  id,
  p = null,
  lo = null,
  hi = null,
  key = crypto.randomUUID(),
  screen = "Full",
) {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [id]);
    await tx.exec("set local role authenticated");
    return (
      await tx.query(
        p
          ? "select public.nh_write($1,$2) result"
          : lo
            ? "select public.nh_read($1,$2,$3) result"
            : "select public.nh_read() result",
        p ? [key, JSON.stringify(p)] : lo ? [lo, hi, screen] : [],
      )
    ).rows[0].result;
  });
}

export async function runExample(db, payload, validatePhoto) {
  const { role, command, lo, hi, key, screen, proof } = payload;
  const id = await user(db, role);
  if (
    command?.op === "employee" &&
    !command.id &&
    !(
      await db.query("select 1 from auth.users where email=$1", [command.email])
    ).rows.length &&
    (await db.query("select role from nh.staff where id=$1", [id])).rows[0]
      .role === "Owner"
  )
    await db.query("insert into auth.users values(gen_random_uuid(),$1)", [
      command.email,
    ]);
  const result = proof
    ? await storeProof(db, id, proof, validatePhoto)
    : await call(db, id, command, lo, hi, key, screen);
  if (!proof && !command)
    result.demoPeople = (
      await db.query(
        "select id,name,role from nh.staff where active order by role,name",
      )
    ).rows;
  return result;
}
