# Tables et événements

Les réglages sont conservés dans le JSON `settings` de la base de réservations du VPS.

- `tables`: tailles et quantités (`seats`, `count`), sans regroupement automatique.
- `durationMinutes`: durée d’occupation habituelle, 120 minutes par défaut.
- `events`: nom, date unique, activation, horaires, durée et tables. Un événement actif remplace toute la journée habituelle. Chaque événement accepte un minimum et un maximum de convives par demande. Le maximum explicite remplace la limite habituelle et doit tenir sur une seule table. Le délai et l’ouverture restent communs.
- Sans tables habituelles, le mode historique de capacité par créneau est conservé.

`GET /api/reservations/availability?date=YYYY-MM-DD&guests=2` retourne seulement les créneaux et leurs disponibilités, avec le nom de l’événement. Les données des clients ne sont jamais exposées.

La base du gateway nécessite trois colonnes supplémentaires dans `bookings`: `table_key TEXT`, `duration_minutes INTEGER`, `event_name TEXT`. Les requêtes `inventorySnapshot`, `insertTableBooking` et `dashboardBookings` de `reservation-queries.js` doivent figurer dans `/opt/beef-reservations/queries.json`. Redémarrer le gateway après la mise à jour de la liste autorisée.

L’affectation utilise la plus petite table libre adaptée, puis une insertion conditionnelle atomique vérifie que les réservations actives et les réglages n’ont pas changé. Les chevauchements, y compris après minuit, sont bloqués. Les anciennes demandes sans table sont comptabilisées de manière conservatrice avec une durée de 120 minutes. Refuser, annuler ou supprimer une demande libère sa disponibilité. Une réduction ultérieure des tables ne supprime pas les réservations existantes.

L’interface du pointage et celle du formulaire public appartiennent à deux projets Vercel : publier les deux interfaces après la mise à jour du VPS. Aucune valeur réelle de tables et aucun événement ne sont créés automatiquement.
