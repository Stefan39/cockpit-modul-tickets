-- n8n-Knoten „Tickets schreiben“: der Plan aus `abgleichPlanen` als Base64-JSON `{upserts, erledigt}` in einer Anweisung.
-- Die Löschmarke (`geloescht_am`) setzen nur Menschen; sie bleibt. Nie DELETE. `erledigt` markiert nur der Lauf, der die
-- Sperre noch hält ($2 seine Kennung).
WITH eingabe AS (
    SELECT convert_from(decode($1, 'base64'), 'UTF8')::jsonb AS j
), geschrieben AS (
    INSERT INTO tickets.ticket AS t
           (id, quelle, schluessel, titel, projekt, typ, status, status_kategorie, prioritaet, zustaendig_name,
            zustaendig_email, faellig_am, url, erstellt_am, aktualisiert_am)
    SELECT u.id, u.quelle, u.schluessel, u.titel, u.projekt, u.typ, u.status, u.status_kategorie, u.prioritaet,
           u.zustaendig_name, u.zustaendig_email, u.faellig_am, u.url,
           coalesce(u.erstellt_am, now()), coalesce(u.aktualisiert_am, now())
      FROM eingabe, jsonb_to_recordset(eingabe.j -> 'upserts') AS u (
           id text, quelle text, schluessel text, titel text, projekt text, typ text, status text, status_kategorie text,
           prioritaet text, zustaendig_name text, zustaendig_email text, faellig_am date, url text,
           erstellt_am timestamptz, aktualisiert_am timestamptz)
    ON CONFLICT (id) DO UPDATE
       SET titel = EXCLUDED.titel,
           projekt = EXCLUDED.projekt,
           typ = EXCLUDED.typ,
           status = EXCLUDED.status,
           status_kategorie = EXCLUDED.status_kategorie,
           prioritaet = EXCLUDED.prioritaet,
           zustaendig_name = EXCLUDED.zustaendig_name,
           zustaendig_email = EXCLUDED.zustaendig_email,
           faellig_am = EXCLUDED.faellig_am,
           url = EXCLUDED.url,
           erstellt_am = EXCLUDED.erstellt_am,
           aktualisiert_am = EXCLUDED.aktualisiert_am,
           abgeglichen_am = now()
    RETURNING 1
), erledigt AS (
    UPDATE tickets.ticket
       SET status_kategorie = 'erledigt', aktualisiert_am = now(), abgeglichen_am = now()
     WHERE quelle = 'jira' AND geloescht_am IS NULL AND status_kategorie <> 'erledigt'
       AND EXISTS (SELECT 1 FROM tickets.sperre WHERE name = 'tickets-sync' AND inhaber = $2 AND bis > now())
       AND id IN (SELECT jsonb_array_elements_text(eingabe.j -> 'erledigt') FROM eingabe)
    RETURNING 1
)
SELECT (SELECT count(*) FROM geschrieben)::int AS geschrieben, (SELECT count(*) FROM erledigt)::int AS erledigt;
