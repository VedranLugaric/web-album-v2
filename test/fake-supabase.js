// Stand-in for Supabase: runs the real supabase/setup.sql in PGlite, so rules are tested without an account.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';

const USER = '00000000-0000-0000-0000-000000000001';
const STRANGER = '00000000-0000-0000-0000-000000000002';
const FACTOR = '00000000-0000-0000-0000-0000000000f1';
export const CODE = '123456';

export async function startFake(port = 0) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated;
    create schema extensions; create extension pgcrypto schema extensions;
    create schema auth; create schema storage;
    create table auth.users (instance_id uuid, id uuid primary key, aud text, role text, email text unique, encrypted_password text,
      email_confirmed_at timestamptz, confirmation_token text, recovery_token text, email_change_token_new text, email_change text,
      raw_app_meta_data jsonb, raw_user_meta_data jsonb, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz);
    create table auth.identities (id uuid primary key default gen_random_uuid(), provider_id text not null, provider text not null,
      user_id uuid not null references auth.users on delete cascade, identity_data jsonb not null,
      last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz, unique (provider_id, provider));
    create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users on delete cascade);
    create table auth.mfa_factors (id uuid primary key, user_id uuid references auth.users on delete cascade, status text);
    create function auth.jwt() returns jsonb language sql stable as
      $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (bucket_id text, name text, created_at timestamptz default clock_timestamp(), metadata jsonb,
      primary key (bucket_id, name));
    alter table storage.objects enable row level security;
    grant usage on schema public, auth, storage, extensions to anon, authenticated;
    grant all on storage.objects to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    insert into auth.users (id, email, encrypted_password)
      values ('${USER}', 'a@example.com', extensions.crypt('test-lozinka', extensions.gen_salt('bf', 4)));`);
  await db.exec(fs.readFileSync(new URL('../supabase/setup.sql', import.meta.url), 'utf8'));
  await db.exec(`insert into auth.users (id) values ('${STRANGER}')`);
  const files = new Map();

  const claims = new Map(); // what each access token says; it stays valid when its session ends, as the real ones do
  const as = (token, work) => db.transaction(async (tx) => {
    const said = claims.get(token);
    await tx.query("select set_config('request.jwt.claims', $1, true)", [said ? JSON.stringify(said) : '']);
    await tx.exec(`set local role ${said ? 'authenticated' : 'anon'}`);
    return work(tx);
  });
  const user = async (id) => ({
    email: (await db.query('select email from auth.users where id = $1', [id])).rows[0].email,
    factors: (await db.query('select id, status from auth.mfa_factors where user_id = $1', [id])).rows,
  });
  function grant(said) {
    const token = crypto.randomUUID();
    claims.set(token, said);
    return { access_token: token, refresh_token: token, expires_in: 3600 };
  }
  async function signIn(sub) {
    const session = crypto.randomUUID();
    await db.query('insert into auth.sessions values ($1, $2)', [session, sub]);
    await db.query('update auth.users set last_sign_in_at = now() where id = $1', [sub]);
    return grant({ sub, session_id: session, aal: 'aal1', amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }] });
  }
  const knows = async (email, password) => (await db.query(
    'select id from auth.users where email = $1 and encrypted_password = extensions.crypt($2, encrypted_password)', [email, password])).rows[0]?.id;

  async function handle(req, body) {
    const url = new URL(req.url, 'http://x');
    const token = req.headers.authorization?.slice(7);
    const p = url.pathname;
    if (p === '/auth/v1/token') {
      const { email, password, refresh_token: old } = JSON.parse(body);
      if (old) return claims.has(old) ? [200, grant(claims.get(old))] : [400, { code: 400, error_code: 'refresh_token_not_found' }];
      const id = await knows(email, password);
      return id ? [200, { ...await signIn(id), user: await user(id) }] : [400, { code: 400, error_code: 'invalid_credentials' }];
    }
    if (p.startsWith('/auth/v1/')) {
      const said = claims.get(token);
      if (!said) return [401, { error_code: 'no_authorization' }];
      if (!(await db.query('select 1 from auth.sessions where id = $1', [said.session_id])).rows.length)
        return [403, { code: 403, error_code: 'session_not_found' }];
      if (p === '/auth/v1/logout') {
        await db.query('delete from auth.sessions where id = $1', [said.session_id]);
        return [204];
      }
      if (p === '/auth/v1/user' && req.method === 'PUT') { // with the settings from README
        const { password, current_password: current } = JSON.parse(body);
        const { email, factors } = await user(said.sub);
        if (said.aal !== 'aal2' && factors.some((f) => f.status === 'verified')) return [401, { code: 401, error_code: 'insufficient_aal' }];
        if (!await knows(email, current)) return [400, { code: 400, error_code: 'current_password_invalid' }];
        if (password === current) return [422, { code: 422, error_code: 'same_password' }];
        if (password.length < 12) return [422, { code: 422, error_code: 'weak_password' }];
        await db.query("update auth.users set encrypted_password = extensions.crypt($1, extensions.gen_salt('bf', 4)) where id = $2", [password, said.sub]);
        await db.query('delete from auth.sessions where user_id = $1 and id <> $2', [said.sub, said.session_id]);
      }
      if (p === '/auth/v1/user') return [200, await user(said.sub)];
      if (p === '/auth/v1/factors') {
        await db.query("insert into auth.mfa_factors values ($1, $2, 'unverified') on conflict do nothing", [FACTOR, said.sub]);
        return [200, { id: FACTOR, type: 'totp', totp: { secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/Album:a@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Album' } }];
      }
      if (p.endsWith('/challenge')) return [200, { id: 'challenge' }];
      if (p.endsWith('/verify')) {
        if (JSON.parse(body).code !== CODE) return [422, { code: 422, error_code: 'mfa_verification_failed' }];
        await db.query("update auth.mfa_factors set status = 'verified' where id = $1", [FACTOR]);
        return [200, grant({ ...said, aal: 'aal2' })];
      }
      if (req.method === 'DELETE') {
        await db.query("delete from auth.mfa_factors where id = $1 and (status = 'unverified' or $2)", [FACTOR, said.aal === 'aal2']);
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
    db, files, as, claims, stranger: (await signIn(STRANGER)).access_token, url: `http://localhost:${server.address().port}`,
    stop: async () => { server.closeAllConnections(); server.close(); await db.close(); },
  };
}
