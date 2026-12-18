'use strict';

/**
 * Réception du formulaire de contact — fonction serveur Vercel.
 *
 * Principes (cf. skill security-hardening) :
 *  §1  fail-closed : aucun secret en dur, refus de servir si la configuration manque
 *  §4  validation : l'objet est RECONSTRUIT champ par champ, jamais le corps brut
 *  §5  refus des clés d'injection ($, __proto__, constructor, prototype)
 *  §6  toute donnée utilisateur est échappée avant d'entrer dans l'e-mail HTML
 *  §10 erreurs génériques côté client, détail uniquement dans les journaux
 *  §27 plafond global : un endpoint public qui appelle un service facturé
 *      doit être borné (denial of wallet)
 *  §32 le consentement est un booléen strict ; sa date est posée par le serveur
 *  §33 destinataire FIXE côté serveur, jamais lu dans le corps de la requête
 */

const TYPES_PROJET = [
  'Maison individuelle / villa',
  'Immeuble ou bâtiment à étages',
  'École ou bâtiment public',
  'Travaux routiers / aménagements',
  'Chambre froide',
  'Finitions / second œuvre',
  'Études techniques (sol, plans 3D, béton armé)',
  'Autre',
];

const BUDGETS = [
  '',
  'Moins de 10 millions FCFA',
  '10 à 25 millions FCFA',
  '25 à 50 millions FCFA',
  '50 à 100 millions FCFA',
  'Plus de 100 millions FCFA',
  'Je ne sais pas encore',
];

const CLES_INTERDITES = /^(\$|__proto__$|constructor$|prototype$)/;

// Limites de débit. En mémoire : propre à chaque instance tiède, donc
// best-effort. C'est une première barrière, pas une garantie — voir README.
const FENETRE_MS = 10 * 60 * 1000;
const MAX_PAR_IP = 5;
const MAX_GLOBAL = 60; // plafond anti « denial of wallet » (§27)
const compteurs = new Map();
let global = { debut: 0, n: 0 };

function trop(cle, max, maintenant) {
  for (const [k, v] of compteurs) if (maintenant - v.debut > FENETRE_MS) compteurs.delete(k);
  let e = compteurs.get(cle);
  if (!e || maintenant - e.debut > FENETRE_MS) e = { debut: maintenant, n: 0 };
  e.n += 1;
  compteurs.set(cle, e);
  return e.n > max;
}

function echapper(v) {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function texte(v, min, max) {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\s+/g, ' ');
  if (s.length < min || s.length > max) return null;
  return s;
}

function bloc(v, min, max) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (s.length < min || s.length > max) return null;
  return s;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, erreur: 'methode' });
  }

  // §1 — configuration obligatoire : on refuse plutôt que d'échouer en silence.
  const CLE = process.env.RESEND_API_KEY || '';
  const DESTINATAIRE = process.env.CONTACT_TO || '';
  const EXPEDITEUR = process.env.CONTACT_FROM || 'Site Builder’s <onboarding@resend.dev>';
  if (!CLE || !DESTINATAIRE) {
    console.error('[contact] configuration absente : RESEND_API_KEY et/ou CONTACT_TO');
    return res.status(503).json({ ok: false, erreur: 'indisponible' });
  }

  const maintenant = Date.now();
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'inconnue';

  if (maintenant - global.debut > FENETRE_MS) global = { debut: maintenant, n: 0 };
  global.n += 1;
  if (global.n > MAX_GLOBAL) {
    console.warn('[contact] plafond global atteint');
    return res.status(429).json({ ok: false, erreur: 'trop_de_demandes' });
  }
  if (trop(ip, MAX_PAR_IP, maintenant)) {
    return res.status(429).json({ ok: false, erreur: 'trop_de_demandes' });
  }

  const corps = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
  if (!corps) return res.status(400).json({ ok: false, erreur: 'corps' });

  // §5 — une tentative d'injection est un signal, on refuse et on journalise.
  for (const k of Object.keys(corps)) {
    if (CLES_INTERDITES.test(k)) {
      console.warn('[contact] cle suspecte refusee', { ip, cle: k });
      return res.status(400).json({ ok: false, erreur: 'corps' });
    }
  }

  // Champ piège : un robot le remplit, un humain ne le voit pas.
  // On répond comme si tout allait bien, sans rien envoyer.
  if (typeof corps.website === 'string' && corps.website.trim() !== '') {
    console.warn('[contact] champ piege rempli', { ip });
    return res.status(200).json({ ok: true });
  }

  // §4 — reconstruction en liste blanche.
  const nom = texte(corps.fullName, 2, 100);
  const telephone = texte(corps.phone, 5, 30);
  const email = texte(corps.email, 5, 160);
  const lieu = texte(corps.location, 2, 120);
  const message = bloc(corps.message, 10, 3000);
  const typeProjet = TYPES_PROJET.includes(corps.projectType) ? corps.projectType : null;
  const budget = BUDGETS.includes(corps.budget) ? corps.budget : '';
  const consentement = corps.consent === true; // §32 : booléen strict, pas "true"

  const emailOk =
    email &&
    !/[\r\n]/.test(email) && // pas d'injection d'en-tête via reply-to
    /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email);
  const telOk = telephone && /^[0-9+\-\s().]{5,30}$/.test(telephone);

  if (!nom || !telOk || !emailOk || !typeProjet || !lieu || !message || !consentement) {
    return res.status(400).json({ ok: false, erreur: 'champs' });
  }

  const recuLe = new Date().toISOString(); // §32 : date posée par le serveur
  const l = (etiquette, valeur) =>
    `<tr><td style="padding:6px 14px 6px 0;color:#6b6b6b;vertical-align:top;white-space:nowrap">${echapper(
      etiquette,
    )}</td><td style="padding:6px 0;color:#0D1826"><strong>${echapper(valeur)}</strong></td></tr>`;

  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:14px;line-height:1.6;color:#0D1826">
<h2 style="margin:0 0 4px;font-size:18px">Nouvelle demande de projet</h2>
<p style="margin:0 0 18px;color:#6b6b6b">Reçue via le formulaire de contact du site.</p>
<table style="border-collapse:collapse;margin-bottom:18px">
${l('Nom', nom)}${l('Téléphone', telephone)}${l('Email', email)}${l('Type de projet', typeProjet)}${l(
    'Localisation',
    lieu,
  )}${l('Budget', budget || 'Non précisé')}${l('Reçue le', recuLe)}
</table>
<div style="border-left:3px solid #A9874A;padding:10px 0 10px 14px;white-space:pre-wrap">${echapper(
    message,
  )}</div>
<p style="margin:18px 0 0;color:#6b6b6b;font-size:12px">Consentement au recontact accordé. Répondre à ce message écrit directement au demandeur.</p>
</div>`;

  const txt = [
    'Nouvelle demande de projet',
    '',
    `Nom           : ${nom}`,
    `Téléphone     : ${telephone}`,
    `Email         : ${email}`,
    `Type de projet: ${typeProjet}`,
    `Localisation  : ${lieu}`,
    `Budget        : ${budget || 'Non précisé'}`,
    `Reçue le      : ${recuLe}`,
    '',
    message,
  ].join('\n');

  try {
    const controleur = AbortSignal.timeout(10000);
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${CLE}`, 'Content-Type': 'application/json' },
      signal: controleur,
      body: JSON.stringify({
        from: EXPEDITEUR,
        to: [DESTINATAIRE], // §33 : fixe, jamais lu dans la requête
        reply_to: email,
        subject: `Demande de projet — ${nom} (${typeProjet})`,
        html,
        text: txt,
      }),
    });

    if (!r.ok) {
      // §10 : le détail reste dans les journaux, le client reçoit un message générique.
      console.error('[contact] echec fournisseur', r.status, (await r.text()).slice(0, 400));
      return res.status(502).json({ ok: false, erreur: 'envoi' });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('[contact] exception', e && e.message);
    return res.status(502).json({ ok: false, erreur: 'envoi' });
  }
};
