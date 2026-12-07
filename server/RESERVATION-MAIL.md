# Notifications des réservations

L’application envoie depuis `reservation@beefhouse-marseille.fr` :
- un accusé de réception au client après enregistrement de sa demande, explicitement non confirmée ;
- une confirmation, un refus ou une annulation après traitement par le superadmin.

Aucun e-mail n’est envoyé au restaurant : les demandes arrivent dans le pointage. L’expéditeur n’est pas une boîte de réception ; le pied de message précise de ne pas répondre. Les MX Hostinger existants restent inchangés.

## VPS

Postfix reçoit uniquement sur `127.0.0.1:25`, puis livre en SMTP direct. Sa file d’attente assure les nouvelles tentatives pendant un jour. L’API signe les messages en DKIM via Nodemailer 10.6.4 et les confie au SMTP local. Aucun abonnement de messagerie externe n’est utilisé.

- Clé privée : `/etc/beef-reservation-mail/dkim.pem`, permissions 0640 root:presence ; ne jamais committer ni afficher.
- Dépendance runtime isolée : `/opt/beef-reservation-mail/node_modules/nodemailer/dist/esm/nodemailer.js`.
- Variables dans `/etc/presence-reservations.env` : `RESERVATION_MAIL_ENABLED=1`, `RESERVATION_DKIM_KEY`, `RESERVATION_NODEMAILER_MODULE`.
- SPF : `v=spf1 ip4:51.255.37.57 include:_spf.mail.hostinger.com ~all`.
- DKIM : sélecteur `reservation2026`, clé publique dans le TXT `reservation2026._domainkey`.
- DMARC existant conservé : `v=DMARC1; p=none`.
- Journaux : `/var/log/beef-reservation-mail.log`, rotation quotidienne, 14 archives.
- Commandes de diagnostic : `postqueue -p`, `systemctl status postfix presence-api`, `postconf inet_interfaces default_transport relay_transport`.
- Configuration requise : `inet_interfaces=loopback-only`, `default_transport=smtp`, `relay_transport=relay`, `myhostname=vps-08546be1.vps.ovh.net`.

`queued` signifie accepté par le serveur local, pas remis dans la boîte du client. `failed` et `not_configured` n’annulent jamais une réservation déjà enregistrée. Pour compatibilité avec l’ancienne interface, une réponse de changement de statut utilise `notification=sent` avec `mailStatus=queued` lorsque Postfix a accepté le message. L’état stocké dans la base reste `queued`.

## Validation du 7 décembre 2026

10 tests réussis : autorisations, capacité, doublons, limites par IP, templates, génération de signature et absence de double notification après confirmation. Compilation réussie. DNS DKIM comparé à la clé publique du serveur. Deux tests SMTP signés délivrés à la boîte locale root, sans message à un client ni création de réservation de test en production. La réception dans une boîte externe et le classement hors spam n’ont pas été testés.

Dernière sauvegarde de déploiement : `/var/backups/beef-reservations/mail-hyvEh4`. Pour désactiver l’envoi : fixer `RESERVATION_MAIL_ENABLED=0` et redémarrer `presence-api.service` ; les réservations continuent d’être enregistrées.
