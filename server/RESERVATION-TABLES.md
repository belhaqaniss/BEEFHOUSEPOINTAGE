# Tables et disponibilités

La base de réservations séparée requiert la colonne table_numbers, ajoutée une seule fois avec reservation-tables.sql. Ne pas exécuter cette migration sur la base de pointage.

La liste reservation-gateway-queries.json correspond aux requêtes déployées dans /opt/beef-reservations/queries.json. Redémarrer beef-reservations.service après mise à jour de la liste, puis presence-api.service après installation des modules.

setReservationTables enregistre les repères de salle (ex. 12, 14 ou Terrasse 3) sans modifier l’affectation automatique table_key ni les tailles de tables configurées. Ces repères sont internes et ne sont pas envoyés par e-mail.

reservationSeating retourne les horaires de la date et les places des tables libres sur la durée configurée ; les demandes en attente et confirmées occupent les tables. Les événements remplacent l’inventaire et les horaires du jour. Sans inventaire, le calcul suit la capacité par créneau, comme la réservation existante. Les numéros saisis sont des libellés, pas un plan de salle contrôlant les doubles affectations.
