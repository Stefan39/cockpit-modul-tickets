# Modul „Tickets“ verwalten (Betriebs-Admin)

Das Modul ist ein **Fachmodul**: Die Tickets sind Daten Ihres Betriebs. Die Betreuung sieht es nur, wenn Sie es unter
Verwaltung → Betreuung freigeben (wie jedes Fachmodul).

## Installieren

Unter **Verwaltung → Module → Modul hinzufügen**: Adresse `https://github.com/Stefan39/cockpit-modul-tickets`, Version
`0.2.0`. Vorher eine Sicherung der Datenbank anlegen lassen. Den Abgleich richtet danach die Betreuung ein
([Betreuer-Handbuch](../betreuer/tickets.md)); war das Modul schon von Hand eingerichtet, braucht sie vorher den Abschnitt
„Von 0.1.0 umsteigen“. Ein Fork dieses Repos, etwa für ein anderes Ticketsystem, ist eine fremde Quelle: ihn installiert
nur ein Betriebs-Admin (auf der Betreiber-Instanz auch der Betreuer), mit dem Häkchen „Ich vertraue dieser Quelle“.

## Rechte

Eigene Rechte bringt das Modul nicht mit. Wer das Modul sieht (Betriebs-Admins und Mitarbeiter), sieht alle abgeglichenen
Tickets, auch die anderer. Welche Projekte abgeglichen werden, legt fest, wer den Abgleich einrichtet.

## Meldungen

| Ereignis | Schwere | Bedeutung |
| --- | --- | --- |
| Ticket zu einem Auftrag nicht angelegt | Störung | Ein anderes Modul hat ein Ticket beauftragt, Jira hat es abgelehnt. Der Auftrag bleibt „In Arbeit“; der Agent versucht es weiter, bis die Ursache behoben ist. Gemeldet je Auftrag höchstens einmal am Tag. |
| Abgleich mit Jira gestört | Störung | Jira oder das Cockpit hat nicht wie erwartet geantwortet. Die Liste zeigt den letzten Stand; nichts wird als erledigt markiert. Höchstens einmal am Tag. |

## Ticket erzeugen

Das Modul bietet anderen Modulen die Fähigkeit **Ticket erzeugen** an. Den Knopf dafür zeigt das jeweilige Modul (ab seiner
Version mit dieser Funktion), und nur, solange „Tickets“ aktiv ist.

## Widgets

„Meine offenen Tickets“ (2×1) zeigt jedem Konto seine eigenen Tickets, zugeordnet über die E-Mail-Adresse. „Tickets nach
Status“ (1×1) zählt alle offenen. Beide fügen Sie unter Dashboards hinzu.
