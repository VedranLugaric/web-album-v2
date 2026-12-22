// Stand-in for Supabase: runs the real supabase/setup.sql in PGlite, so rules are tested without an account.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
import http from 'node:http';

const USER = '00000000-0000-0000-0000-000000000001';
const STRANGER = '00000000-0000-0000-0000-000000000002';
// adminCode is what the organizer gets after also typing the code from the phone.
export const tokens = { admin: 'token-admin', adminCode: 'token-admin-code', stranger: 'token-stranger' };
const FACTOR = '00000000-0000-0000-0000-0000000000f1';
export const CODE = '123456';

export async function startFake(port = 0) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated;
    create schema extensions; create extension pgcrypto schema extensions;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select jsonb_build_object('aal', current_setting('request.aal', true)) $$;
    create table auth.mfa_factors (id uuid primary key, user_id uuid references auth.users, status text);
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
    const uid = { [tokens.admin]: USER, [tokens.adminCode]: USER, [tokens.stranger]: STRANGER }[token] ?? '';
    await tx.query("select set_config('request.uid', $1, true), set_config('request.aal', $2, true)",
      [uid, token === tokens.adminCode ? 'aal2' : 'aal1']);
    await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`);
    return work(tx);
  });

  const user = async () => ({ factors: (await db.query('select id, status from auth.mfa_factors')).rows });

  async function handle(req, body) {
    const url = new URL(req.url, 'http://x');
    const token = req.headers.authorization?.slice(7);
    const p = url.pathname;
    if (p === '/auth/v1/token') {
      const ok = url.searchParams.get('grant_type') === 'refresh_token' || JSON.parse(body).password === 'test-lozinka';
      return ok ? [200, { access_token: tokens.admin, refresh_token: 'r', expires_in: 3600, user: await user() }]
        : [400, { code: 400, error_code: 'invalid_credentials' }];
    }
    if (p === '/auth/v1/logout') return [204];
    if (p.startsWith('/auth/v1/')) {
      if (![tokens.admin, tokens.adminCode].includes(token)) return [401, { error_code: 'no_authorization' }];
      if (p === '/auth/v1/user') return [200, await user()];
      if (p === '/auth/v1/factors') {
        await db.query("insert into auth.mfa_factors values ($1, $2, 'unverified') on conflict do nothing", [FACTOR, USER]);
        return [200, { id: FACTOR, type: 'totp', totp: { secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/Album:a@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Album' } }];
      }
      if (p.endsWith('/challenge')) return [200, { id: 'challenge' }];
      if (p.endsWith('/verify')) {
        if (JSON.parse(body).code !== CODE) return [422, { code: 422, error_code: 'mfa_verification_failed' }];
        await db.query("update auth.mfa_factors set status = 'verified' where id = $1", [FACTOR]);
        return [200, { access_token: tokens.adminCode, refresh_token: 'r', expires_in: 3600 }];
      }
      if (req.method === 'DELETE') {
        await db.query("delete from auth.mfa_factors where id = $1 and (status = 'unverified' or $2)", [FACTOR, token === tokens.adminCode]);
        return [200, { id: FACTOR }];
      }
    }
    if (p.startsWith('/rest/v1/rpc/')) {
      const args = Object.entries(JSON.parse(body));
      const sql = `select public.${p.slice(13)}(${args.map(([k], i) => `${k} => $${i + 1}`)}) as r`;
      const { rows } = await as(token, (tx) => tx.query(sql, args.map(([, v]) => v)));
      return rows[0].r === '' ? [204] : [200, rows[0].r];
    }
    const PUBLIC = '/storage/v1/object/public/album-photos/';
    if (p.startsWith(PUBLIC)) return files.has(p.slice(PUBLIC.length)) ? [200, files.get(p.slice(PUBLIC.length))] : [400, {}];
    if (p === '/storage/v1/object/album-photos' && req.method === 'DELETE') {
      const { rows } = await as(token, (tx) =>
        tx.query("delete from storage.objects where bucket_id = 'album-photos' and name = any($1) returning name", [JSON.parse(body).prefixes]));
      rows.forEach((r) => files.delete(r.name));
      return [200, rows];
    }
    const name = p.replace('/storage/v1/object/album-photos/', '');
    await as(token, (tx) => tx.query("insert into storage.objects (bucket_id, name, metadata) values ('album-photos', $1, $2)",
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
      const real = { 23505: 409, 42501: 403, P0001: 400, 23514: 400 }[err.code] ?? 500;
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
    db, files, as, url: `http://localhost:${server.address().port}`,
    stop: async () => { server.closeAllConnections(); server.close(); await db.close(); },
  };
}
