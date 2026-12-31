# Tables et disponibilités

La base de réservations séparée requiert la colonne table_numbers, ajoutée une seule fois avec reservation-tables.sql. Ne pas exécuter cette migration sur la base de pointage.

La liste reservation-gateway-queries.json correspond aux requêtes déployées dans /opt/beef-reservations/queries.json. Redémarrer beef-reservations.service après mise à jour de la liste, puis presence-api.service après installation des modules.

setReservationTables enregistre les repères de salle (ex. 12, 14 ou Terrasse 3) sans modifier l’affectation automatique table_key ni les tailles de tables configurées. Ces repères sont internes et ne sont pas envoyés par e-mail.

reservationSeating retourne les horaires de la date et les places des tables libres sur la durée configurée ; les demandes en attente et confirmées occupent les tables. Les événements remplacent l’inventaire et les horaires du jour. Sans inventaire, le calcul suit la capacité par créneau, comme la réservation existante. Les numéros saisis sont contrôlés par les triggers de reservation-guards.sql : une table ne peut pas être affectée à deux réservations actives dont les périodes se chevauchent, y compris après minuit. Les numéros séparés par une virgule ou une barre oblique sont enregistrés séparément.

## Protection des doublons

Installer reservation-guards.sql sur la base de réservations, puis utiliser reservation-gateway-server.mjs dans /opt/beef-reservations/server.mjs. Les triggers refusent une seconde réservation active pour une même date si son téléphone normalisé ou son e-mail correspond. Les réservations annulées/refusées libèrent ce blocage. Les e-mails ignorent la casse et les téléphones français acceptent les variantes 06, +33 et 0033. Le gateway retourne les conflits en 409 et reservation-admin.js les traduit en messages lisibles. Ces contrôles s’appliquent aux réservations publiques et manuelles et aux réactivations, atomiquement en base. Aucune réservation existante n’est supprimée.

## Créneaux indépendants

Un événement peut définir independentSlots=true et capacity=150. Chaque horaire consomme alors sa propre capacité, sans tenir compte des tables ni du chevauchement avec un autre horaire. Les demandes en attente et confirmées comptent ensemble. Les insertions publiques et manuelles vérifient atomiquement la limite du créneau. Les numéros de table restent exclusifs pour le même jour et le même horaire ; les autres événements conservent le contrôle par durée. Installer les triggers de reservation-guards.sql révisés pour cette règle.

## Modification des réservations

editReservation est réservé aux admins/superadmins du restaurant. La requête porte editVersion reçu dans le carnet, protège les modifications concurrentes et conserve le statut, l’identifiant et la date de création. Elle réévalue l’inventaire et la capacité du créneau en excluant la réservation modifiée, puis enregistre les changements dans une seule requête conditionnelle. Les triggers de contact et de table restent actifs. Aucun e-mail automatique n’est envoyé. Mettre à jour la liste reservation-gateway-queries.json du gateway pour autoriser editInventorySnapshot et editBookingSql avant de déployer reservation-edit.js, reservation-admin.js et index.js.

La recherche et les tris agissent sur la liste chargée pour la date sélectionnée. L’export PDF utilise exactement la liste filtrée et triée affichée, avec date, heure, nom, nombre de personnes, tables, téléphone et statut, sur plusieurs pages si nécessaire.

## Plafonds de tables par créneau

Les événements en capacité indépendante peuvent définir tableLimitedSlots (liste d’horaires). Pour ces horaires seulement, les tailles et quantités de tables de l’événement sont des plafonds. Une allocation déterministe place d’abord les grands groupes, puis les petits sur la plus petite table libre adaptée ; les tables de plus grande taille peuvent recevoir de plus petits groupes. Les autres créneaux conservent leur capacité en personnes. Le site public, les saisies manuelles et les modifications utilisent ce même calcul. Le SQL reservation-slot-table-limits.sql ajoute les contrôles atomiques avant insertion, changement de créneau, modification du nombre de personnes et activation d’une réservation. Installer ces triggers et le gateway révisé pour le message RESERVATION_TABLE_CAPACITY_FULL. Les réservations existantes sont conservées.

### Catégories strictes

Les créneaux plafonnés ne reportent plus les petits groupes vers une taille plus grande : 1-2 personnes utilisent la catégorie 2, 3-4 la catégorie 4, 5-6 la catégorie 6 selon les tailles configurées. Le plafond de chaque catégorie et la capacité globale sont contrôlés en base. Les réservations antérieures au-delà du plafond sont conservées et signalées ; les nouvelles sont refusées. Une modification sans changement de date, horaire, taille de groupe ou statut actif conserve la réservation existante.
