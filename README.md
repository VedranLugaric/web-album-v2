# Web album za vjenčanja, druga verzija

Gosti skeniraju QR kod i dodaju slike u album, bez prijave i instalacije. Izgled prati https://www.zlatkolugaric.com/.

Aplikacija radi na dva načina, s istim sučeljem (`docs`):

| | Supabase + GitHub Pages | Vlastiti server |
|---|---|---|
| Kartica | ne | ovisi o serveru |
| Slike | smanjene na 2048 px, ukupno do 1 GB | i originali, koliko stane na disk |
| Uključuje se | popunjen `docs/config.js` | pokretanje `server.js` |

## Supabase + GitHub Pages

**Supabase**

1. Na https://supabase.com otvorite račun i novi projekt (regija: Europa).
2. Authentication > Users > Add user > Create new user: upišite svoj e-mail i dugu lozinku, uključite Auto Confirm User.
   To je prijava glavnog administratora. Ostale poslije dodaje na stranici.
3. Zaštita projekta:
   - Authentication > Sign In / Providers: isključite "Allow new users to sign up". Pod Email isključite "Enable magic
     links and email OTP", a uključite "Secure password change" i "Require current password when updating" te postavite
     najkraću lozinku na 12 znakova.
   - Database > Settings: uključite "Enforce SSL on incoming connections" i kliknite "Restrict all access". Stranica se
     s bazom povezuje samo preko HTTPS sučelja, pa joj to ne smeta.
4. SQL Editor: zalijepite cijeli `supabase/setup.sql` i pokrenite ga jednom.
5. Project Settings > API Keys: kopirajte **publishable** ključ, a iz Data API adresu projekta (`https://….supabase.co`).
   Upišite ih u `docs/config.js`. Istu adresu upišite i u redak `Content-Security-Policy` na vrhu `docs/index.html` i
   `docs/album.html`; preglednik stranici ne dopušta vezu ni s kim drugim. **Secret** ključ nikad ne upisujte ni ovdje ni
   drugdje.

**GitHub Pages**

1. Na https://github.com napravite javni repozitorij, npr. `web-album-v2`, i u njega stavite sadržaj ovog projekta
   (bez mapa `node_modules` i `data`).
2. Settings > Pages > Deploy from a branch > `main`, mapa `/docs`.
3. Nakon minute-dvije aplikacija je na `https://KORISNIK.github.io/web-album-v2/`.

Nakon svake izmjene u mapi `docs` pokrenite `npm run stamp`. Preglednik GitHubove datoteke čuva deset minuta, a uz novu
oznaku verzije obično osvježavanje stranice odmah povuče sve nove.

**Stranice**

- `/` je prostor organizatora. Ondje napravite album (imena, datum, kratki opis, naslovna fotografija), preuzmete
  karticu za tisak (A5) ili samo QR kod, pregledate slike po gostu, preuzmete ih, obrišete ili zatvorite album za nove slike.
- `/album.html#ID` je album koji gosti otvaraju QR kodom. Slike vide odmah, najnovije prve, i mogu prikazati samo one
  koje je dodala jedna osoba. Prije prvog dodavanja upišu ime. Uređaj ga pamti, a novo ime mijenja potpis i na svim
  slikama koje su s njega već dodane. Prijavljeni organizator ovdje može sliku obrisati ili je postaviti na naslovnicu.
- `/album.html#primjer` je ogledni album. Slike se u njega dodaju bez upisa imena i ostaju samo na uređaju posjetitelja.

**Prijava u dva koraka** uključuje se u prostoru organizatora: uz lozinku se tada upisuje i kod iz aplikacije na mobitelu.
Ako mobitel izgubite, u Supabaseu otvorite Authentication > Users > svoj korisnik > Remove MFA factors.

**Promjena lozinke** traži sadašnju lozinku i odjavljuje sve ostale uređaje. Pod **Administratori** glavni administrator
dodaje i uklanja druge. Svaki od njih vidi, uređuje i briše sve albume. Prijavljuje se svojim e-mailom i početnom lozinkom,
a lozinku poslije može promijeniti. Ako je zaboravi, uklonite ga i dodajte ponovno. Glavni administrator svoju ulogu može
predati drugome koji se već barem jednom prijavio. Taj odmah postaje glavni, a dotadašnji glavni ostaje običan administrator.
Ako novi glavni izgubi pristup, ulogu vratite u Supabaseovu SQL Editoru, sa svojim e-mailom:

    update album.admins set main = false;
    update album.admins set main = true where user_id = (select id from auth.users where email = 'vi@example.com');

**Slika uz poveznicu** (WhatsApp i slično) zajednička je svim albumima: `docs/img/og.jpg`. GitHub Pages svima šalje istu
stranicu, a dio adrese iza `#` ostaje u pregledniku, pa se ne zna o kojem je albumu riječ. Punu adresu te slike u
`docs/index.html` i `docs/album.html` prilagodite svojoj.

Ne mijenjajte ime repozitorija nakon isprinta, jer je adresa u QR kodu.

**Prije i nakon vjenčanja**

- Besplatni projekt se pauzira nakon 7 dana bez aktivnosti. Dan prije otvorite album, a ako je pauziran, na
  supabase.com kliknite Restore.
- Nakon vjenčanja na računalu kliknite "Preuzmi sve", a u "Uredi" isključite "Gosti mogu dodavati slike".
- Slanje se zaustavlja kad je u cijelom Supabase projektu 950 MB, oko 1500 slika. Mjesečni promet je 5 GB, plus 5 GB iz predmemorije.

**Test opterećenja na pravom projektu:** napravite probni album pa pokrenite
`npm run loadtest:supabase -- ID_ALBUMA 100` (ID je dio adrese iza `#`). Album zatim obrišite.

## Vlastiti server

Na svom računalu: `npm install`, zatim `npm start` i http://localhost:3000. Lozinka je u `data/admin-password.txt`.
Ondje je i mijenjate, a vrijedi od sljedećeg pokretanja. Ovdje je samo jedan administrator.

Na pravom serveru (Docker, domena, otvoreni portovi 80 i 443): kopirajte `.env.example` u `.env`, popunite ga i
pokrenite `docker compose up -d --build`. Lozinka mora imati barem 12 znakova. HTTPS se postavlja sam. Podaci su u mapi `data`.

## Testovi

    npm test
    npm run loadtest
