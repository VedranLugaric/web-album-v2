// Stand-in for Supabase: runs the real supabase/setup.sql in PGlite, so rules are tested without an account.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
import http from 'node:http';

const USER = '00000000-0000-0000-0000-000000000001';
const STRANGER = '00000000-0000-0000-0000-000000000002';
export const tokens = { admin: 'token-admin', stranger: 'token-stranger' };

export async function startFake(port = 0) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated;
    create schema extensions; create extension pgcrypto schema extensions;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (bucket_id text, name text, created_at timestamptz default clock_timestamp(), metadata jsonb,
      primary key (bucket_id, name));
    alter table storage.objects enable row level security;
    grant usage on schema public, auth, storage, extensions to anon, authenticated;
    grant all on storage.objects to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    insert into auth.users values ('${USER}');`);
  await db.exec(fs.readFileSync(new URL('../supabase/setup.sql', import.meta.url), 'utf8'));
  await db.exec(`insert into auth.users values ('${STRANGER}')`);
  const files = new Map();

  const as = (token, work) => db.transaction(async (tx) => {
    const uid = { [tokens.admin]: USER, [tokens.stranger]: STRANGER }[token] ?? '';
    await tx.query("select set_config('request.uid', $1, true)", [uid]);
    await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`);
    return work(tx);
  });

  async function handle(req, body) {
    const url = new URL(req.url, 'http://x');
    const token = req.headers.authorization?.slice(7);
    const p = url.pathname;
    if (p === '/auth/v1/token') {
      const ok = url.searchParams.get('grant_type') === 'refresh_token' || JSON.parse(body).password === 'test-lozinka';
      return ok ? [200, { access_token: tokens.admin, refresh_token: 'r', expires_in: 3600 }]
        : [400, { code: 400, error_code: 'invalid_credentials' }];
    }
    if (p.startsWith('/rest/v1/rpc/')) {
      const args = Object.entries(JSON.parse(body));
      const sql = `select public.${p.slice(13)}(${args.map(([k], i) => `${k} => $${i + 1}`)}) as r`;
      const { rows } = await as(token, (tx) => tx.query(sql, args.map(([, v]) => v)));
      return rows[0].r === '' ? [204] : [200, rows[0].r];
    }
    if (p.startsWith('/rest/v1/')) {
      const { rows } = await as(token, (tx) => tx.query(`select * from public.${p.slice(9)}`));
      return [200, rows];
    }
    const PUBLIC = '/storage/v1/object/public/photos-v2/';
    if (p.startsWith(PUBLIC)) return files.has(p.slice(PUBLIC.length)) ? [200, files.get(p.slice(PUBLIC.length))] : [400, {}];
    if (p === '/storage/v1/object/photos-v2' && req.method === 'DELETE') {
      const { rows } = await as(token, (tx) =>
        tx.query("delete from storage.objects where bucket_id = 'photos-v2' and name = any($1) returning name", [JSON.parse(body).prefixes]));
      rows.forEach((r) => files.delete(r.name));
      return [200, rows];
    }
    const name = p.replace('/storage/v1/object/photos-v2/', '');
    await as(token, (tx) => tx.query("insert into storage.objects (bucket_id, name, metadata) values ('photos-v2', $1, $2)",
      [name, { size: body.length }]));
    files.set(name, body);
    return [200, { Key: name }];
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*, authorization');
    res.setHeader('Access-Control-Allow-Methods', '*');
    if (req.method === 'OPTIONS') return res.end();
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let status, out;
    try {
      [status, out] = await handle(req, Buffer.concat(chunks));
    } catch (err) {
      const real = { 23505: 409, 42501: 403 }[err.code] ?? 500;
      if (real === 500) console.error(err);
      [status, out] = req.url.startsWith('/storage/') && real < 500
        ? [400, { statusCode: String(real), error: err.code, message: err.message }] : [real, { code: err.code, message: err.message }];
    }
    const raw = Buffer.isBuffer(out);
    res.writeHead(status, { 'Content-Type': raw ? 'image/jpeg' : 'application/json' });
    res.end(raw ? out : out === undefined ? '' : JSON.stringify(out));
  });
  await new Promise((done) => server.listen(port, done));
  return {
    db, url: `http://localhost:${server.address().port}`,
    stop: async () => { server.closeAllConnections(); server.close(); await db.close(); },
  };
}
