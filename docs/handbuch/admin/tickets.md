# Modul „Tickets“ verwalten (Betriebs-Admin)

Das Modul ist ein **Fachmodul**: Die Tickets sind Daten Ihres Betriebs. Die Betreuung sieht es nur, wenn Sie es unter
Verwaltung → Betreuung freigeben (wie jedes Fachmodul).

## Installieren

Unter **Verwaltung → Module → Modul hinzufügen**: Adresse `https://github.com/Stefan39/cockpit-modul-tickets`, Version
`0.3.0` (braucht Cockpit 2.10.0 oder neuer). Vorher eine Sicherung der Datenbank anlegen lassen. Den Abgleich richtet danach die Betreuung ein
([Betreuer-Handbuch](../betreuer/tickets.md)). Läuft schon Version 0.2.0, folgt sie dort „Von 0.2.0 aktualisieren“; war das
Modul von Hand eingerichtet, „Von 0.1.0 umsteigen“. Ein Fork dieses Repos, etwa für ein anderes Ticketsystem, ist eine fremde Quelle: ihn installiert
nur ein Betriebs-Admin (auf der Betreiber-Instanz auch der Betreuer), mit dem Häkchen „Ich vertraue dieser Quelle“.

## Einstellungen

Unter **Verwaltung → Module → Einrichten** beim Modul „Tickets“. Alle vier sind Pflicht; solange eine fehlt, gleicht der Agent
nichts ab und meldet, welche.

| Feld | Was Sie eintragen | Beispiel |
| --- | --- | --- |
| Domain des Ticketsystems | Wohin die Links führen dürfen: nur die Domain, ohne `https://`; mehrere durch Komma. Ab Werk `atlassian.net` und für Jira in der Cloud richtig. Muss zur Adresse passen, die die Betreuung im Abgleich hinterlegt (`jiraSeite`), und zur gleichen Einstellung in jedem Modul, das Tickets beauftragt (etwa „Wissen“). | `atlassian.net` |
| Projekte zum Anzeigen | Die Kürzel der Jira-Projekte, deren offene Tickets hier erscheinen, durch Komma getrennt. Das Kürzel steht vor der Ticketnummer: bei `SHOP-12` ist es `SHOP`. | `SHOP, INT` |
| Projekt für neue Tickets | Das eine Kürzel, in dem Aufträge aus dem Cockpit als Ticket entstehen. Es wird immer mit angezeigt. | `SHOP` |
| Art neuer Tickets | Der Name der Vorgangsart in diesem Projekt, so wie er in Jira heißt. | `Aufgabe` oder `Task` |

Änderungen gelten ab dem nächsten Lauf (alle 5 Minuten). **Streichen Sie ein Projekt, gelten seine Tickets als erledigt** und
verschwinden aus der Liste; tragen Sie es wieder ein, kommen die offenen zurück.

## Rechte

Eigene Rechte bringt das Modul nicht mit. Wer das Modul sieht (Betriebs-Admins und Mitarbeiter), sieht alle abgeglichenen
Tickets, auch die anderer. Welche Projekte abgeglichen werden, legt fest, wer die Einstellungen ändern darf (Betriebs-Admin und Betreuer).

## Meldungen

| Ereignis | Schwere | Bedeutung |
| --- | --- | --- |
| Ticket zu einem Auftrag nicht angelegt | Störung | Ein anderes Modul hat ein Ticket beauftragt, Jira hat es abgelehnt. Der Auftrag bleibt „In Arbeit“; der Agent versucht es weiter, bis die Ursache behoben ist. Gemeldet je Auftrag höchstens einmal am Tag. |
| Abgleich mit Jira gestört | Störung | Eine Einstellung fehlt (die Meldung nennt sie), das Token passt nicht, oder Jira oder das Cockpit hat nicht wie erwartet geantwortet. Die Liste zeigt den letzten Stand; nichts wird als erledigt markiert. Token, Einstellungen, der Abruf der Einstellungen aus dem Cockpit und der übrige Abgleich melden je höchstens einmal am Tag. Nur bei Token und Einstellungen gilt: Hatte dazwischen ein Lauf beides in Ordnung, meldet ein neuer Fehler auch am selben Tag wieder. Solange noch etwas fehlt, kommt keine zweite Meldung. |

## Ticket erzeugen

Das Modul bietet anderen Modulen die Fähigkeit **Ticket erzeugen** an. Den Knopf dafür zeigt das jeweilige Modul (ab seiner
Version mit dieser Funktion), und nur, solange „Tickets“ aktiv ist.

## Widgets

„Meine offenen Tickets“ (2×1) zeigt jedem Konto seine eigenen Tickets, zugeordnet über die E-Mail-Adresse. „Tickets nach
Status“ (1×1) zählt alle offenen. Beide fügen Sie unter Dashboards hinzu.
