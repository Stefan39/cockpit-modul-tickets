-- Erfundene Tickets für eine Demo-Instanz des Moduls „Tickets“ (keine echten Daten, Projekte oder Personen). Nach der
-- Fachmigration 0001 einspielen. Die Fälligkeiten liegen relativ zu heute, damit es immer Überfällige gibt. „Meine offenen
-- Tickets“ zeigt sie nur einem Konto mit einer dieser Adressen.
INSERT INTO tickets.ticket (id, quelle, schluessel, titel, projekt, typ, status, status_kategorie, prioritaet,
                            zustaendig_name, zustaendig_email, faellig_am, url, erstellt_am, aktualisiert_am)
SELECT 'demo-' || lower(d.schluessel), 'demo', d.schluessel, d.titel, d.projekt, d.typ, d.status, d.kategorie, d.prioritaet,
       d.name, d.email, tickets.heute() + d.faellig,
       'https://beispiel.invalid.atlassian.net/browse/' || d.schluessel,
       now() - d.alter_tage * interval '2 days', now() - d.alter_tage * interval '1 day'
  FROM (VALUES
    ('SHOP-11', 'Zahlungsart im Bestellablauf ergänzen', 'Demo-Webshop', 'Story', 'In Arbeit', 'in_arbeit', 'Hoch', 'Erika Beispiel', 'erika.beispiel@demo.invalid', -3, 1),
    ('SHOP-12', 'Fehlermeldung beim Gutschein verständlicher machen', 'Demo-Webshop', 'Fehler', 'Zu erledigen', 'offen', 'Mittel', 'Max Muster', 'max.muster@demo.invalid', 6, 2),
    ('SHOP-13', 'Ladezeit der Startseite messen', 'Demo-Webshop', 'Aufgabe', 'Im Review', 'in_arbeit', 'Mittel', 'Erika Beispiel', 'erika.beispiel@demo.invalid', 2, 3),
    ('SHOP-14', 'Produktbilder neu zuschneiden', 'Demo-Webshop', 'Aufgabe', 'Zurückgestellt', 'offen', 'Niedrig', NULL, NULL, NULL, 20),
    ('INT-21', 'Zertifikate der internen Dienste prüfen', 'Demo-Intern', 'Aufgabe', 'Zu erledigen', 'offen', 'Hoch', 'Max Muster', 'max.muster@demo.invalid', -1, 4),
    ('INT-22', 'Anleitung für neue Laptops schreiben', 'Demo-Intern', 'Aufgabe', 'Wartet auf Rückmeldung', 'in_arbeit', 'Niedrig', 'Kim Probe', NULL, NULL, 8),
    ('INT-23', 'Sicherungen probeweise zurückspielen', 'Demo-Intern', 'Aufgabe', 'Blockiert', 'offen', 'Hoch', 'Erika Beispiel', 'erika.beispiel@demo.invalid', 14, 5),
    ('APP-31', 'Anmeldung mit Passkey erproben', 'Demo-App', 'Story', 'Im Test', 'in_arbeit', 'Mittel', 'Kim Probe', NULL, 9, 2),
    ('APP-32', 'Absturz beim Drehen des Geräts', 'Demo-App', 'Fehler', 'In Arbeit', 'in_arbeit', 'Hoch', 'Max Muster', 'max.muster@demo.invalid', NULL, 1),
    ('APP-33', 'Dunkles Design abstimmen', 'Demo-App', 'Aufgabe', 'Fertig', 'erledigt', 'Niedrig', 'Erika Beispiel', 'erika.beispiel@demo.invalid', -10, 6)
  ) AS d (schluessel, titel, projekt, typ, status, kategorie, prioritaet, name, email, faellig, alter_tage);
