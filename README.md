# Builder's Construction — site

Site statique (HTML/CSS/JS) déployé sur Vercel à la racine du domaine.
En ligne : https://builders-construction.vercel.app

## URL

`vercel.json` fixe `cleanUrls: true` et `trailingSlash: false` : les URL
sont `/services`, sans `index.html` ni slash final.

> **À savoir avant de modifier une page** : tous les `href` et `src` sont
> écrits en **racine-absolu** (`/services`, `/assets/...`). C'est obligatoire :
> sans slash final, un chemin relatif se résoudrait depuis la racine et
> casserait le CSS et les images sur toutes les sous-pages.

## Formulaire de contact

Le formulaire poste sur `/api/contact` ([api/contact.js](api/contact.js)),
une fonction serveur Vercel qui envoie l'e-mail via Resend.

L'envoi ne se fait **pas** depuis le navigateur, délibérément : une clé
d'API exposée dans le bundle laisserait n'importe qui envoyer des e-mails
depuis la boîte de l'entreprise et épuiser le quota.

### Mise en service

1. Créer une clé sur https://resend.com/api-keys (compte créé avec
   l'adresse qui doit recevoir les demandes).
2. Dans Vercel, *Project Settings > Environment Variables*, définir
   `RESEND_API_KEY` et `CONTACT_TO` (voir [.env.example](.env.example)).
3. Redéployer.

Tant que ces variables manquent, l'API répond 503 et le formulaire affiche
un message clair avec le téléphone et WhatsApp — jamais un faux « envoyé ».

### Protections

| Risque | Mesure |
|---|---|
| Relais d'envoi ouvert | destinataire fixé par `CONTACT_TO`, jamais lu dans la requête |
| Clé volée dans le bundle | la clé ne quitte jamais le serveur |
| Robots | champ piège `website` : réponse 200, aucun envoi |
| Spam / épuisement du quota | 5 envois / 10 min par IP, plafond global 60 / 10 min |
| XSS dans l'e-mail reçu | toute donnée utilisateur échappée |
| Injection d'en-tête e-mail | adresse refusée si elle contient un retour à la ligne |
| Champs forgés | reconstruction en liste blanche, listes fermées, bornes de longueur |
| Pollution de prototype | clés `$...`, `__proto__`, `constructor`, `prototype` refusées |
| Consentement contourné | booléen strict `=== true`, date posée par le serveur |

**Limite connue** : les compteurs de débit sont en mémoire, donc propres à
chaque instance Vercel tiède. C'est une première barrière, pas une garantie.
Pour un verrou strict : Vercel WAF, ou un compteur partagé (Upstash/KV).

### Tests

```sh
node tests/contact.test.js   # 22 tests — la fonction serveur
node tests/form.test.js      # 14 tests — le gestionnaire du navigateur
```

Le premier rejoue les attaques contre l'API (relais ouvert, XSS, injection
d'en-tête, consentement forgé, limites de débit, fail-closed…).
Le second vérifie la propriété la plus importante côté visiteur : **aucun
chemin d'échec n'affiche un faux « envoyé »**, le repli est toujours proposé
et la saisie n'est pas perdue.

Aucun e-mail réel n'est envoyé : `fetch` est simulé dans les deux cas.
