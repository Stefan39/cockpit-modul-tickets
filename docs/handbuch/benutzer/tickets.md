# Tickets (Modul „Tickets“)

Unter **Tickets → Tickets** stehen die offenen Tickets aus Jira. Das Cockpit zeigt sie nur an: bearbeitet, kommentiert und
erledigt werden sie in Jira. Wie frisch der Stand ist, hängt vom Abgleich ab (Agent „Tickets-Abgleich“).

## Die Liste

| Punkt | Wort | Bedeutung |
| --- | --- | --- |
| rot | **Überfällig** | Das Fälligkeitsdatum liegt vor dem heutigen Tag |
| gelb | **In Arbeit** | In Arbeit und nicht überfällig |
| grün | **Offen** | Noch nicht begonnen und nicht überfällig |

Oben stehen die überfälligen Tickets, dann die in Arbeit, dann die offenen; darin die zuletzt geänderten zuerst. Die Liste
zeigt höchstens 200 Tickets. Erledigte Tickets erscheinen nicht.

Über der Liste filtern Sie nach **Projekt**, **Jira-Status** und **Zuständig**, auch kombiniert. „ohne Wert“ findet etwa
Tickets, die niemandem zugewiesen sind. „Filter aufheben“ zeigt wieder alles.

Auf der Detailseite stehen Schlüssel, Projekt, Jira-Status, Zuständig, Typ, Priorität, Fälligkeit und der Link zum Ticket in
Jira (öffnet in einem neuen Tab). Beschreibung und Kommentare speichert das Cockpit nicht. Steht die Adresse
nur als Text da, passt die „Domain des Ticketsystems“ in den Einstellungen nicht; das ändert Ihr Betriebs-Admin.

## Widgets auf der Übersicht

- **Meine offenen Tickets:** bis zu sechs Ihrer Tickets, die nach Fälligkeit nächsten zuerst. Ein Klick öffnet die
  Detailseite. „Ihre“ sind die Tickets, deren Zuständige in Jira dieselbe E-Mail-Adresse haben wie Ihr Cockpit-Konto. Bleibt
  das Widget leer, obwohl Sie Tickets haben, kennt das Cockpit diese Adresse nicht: das behebt, wer den Abgleich
  eingerichtet hat.
- **Tickets nach Status:** alle offenen Tickets je Jira-Status, die fünf häufigsten einzeln, der Rest als „Weitere“.

## Wer was sieht

Liste und Widgets sehen Betriebs-Admins und Mitarbeiter und die Betreuung, wenn der Betriebs-Admin das Modul freigegeben
hat. Alle, die das Modul sehen, sehen alle Tickets; „Meine“ ist eine
Auswahl, keine Zugriffssperre.
