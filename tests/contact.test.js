'use strict';
const path = require('path');
const MOD = path.resolve(process.cwd(), process.argv[2] || 'api/contact.js');

let envois = [];
function reset(env) {
  delete require.cache[require.resolve(MOD)];
  envois = [];
  process.env.RESEND_API_KEY = env.cle === undefined ? 'cle_de_test' : env.cle;
  process.env.CONTACT_TO = env.to === undefined ? 'destinataire@exemple.test' : env.to;
  global.fetch = async (url, opt) => {
    envois.push(JSON.parse(opt.body));
    return { ok: true, status: 200, text: async () => '' };
  };
  return require(MOD);
}

function faireRes() {
  const r = { code: 0, corps: null, entetes: {} };
  r.setHeader = (k, v) => { r.entetes[k] = v; };
  r.status = (c) => { r.code = c; return r; };
  r.json = (o) => { r.corps = o; return r; };
  return r;
}

const VALIDE = {
  fullName: 'Awa Diop', phone: '+221 77 123 45 67', email: 'awa@exemple.test',
  projectType: 'Chambre froide', location: 'Dakar, Patte d\u2019Oie',
  budget: '', message: 'Projet de chambre froide pour un entrepot de poisson.',
  website: '', consent: true,
};

async function appel(h, corps, opt = {}) {
  const res = faireRes();
  await h({ method: opt.method || 'POST', headers: { 'x-forwarded-for': opt.ip || '1.2.3.4' }, body: corps }, res);
  return res;
}

const resultats = [];
function verifier(nom, condition, detail) {
  resultats.push({ nom, ok: !!condition, detail: detail || '' });
}

(async () => {
  // 1. Cas nominal
  let h = reset({});
  let r = await appel(h, { ...VALIDE });
  verifier('cas nominal accepte', r.code === 200 && envois.length === 1, 'code=' + r.code);
  verifier('destinataire fixe cote serveur',
    envois[0] && envois[0].to[0] === 'destinataire@exemple.test', JSON.stringify(envois[0] && envois[0].to));

  // 2. Tentative de detournement du destinataire (§33 relais ouvert)
  h = reset({});
  r = await appel(h, { ...VALIDE, to: 'attaquant@mal.test', CONTACT_TO: 'attaquant@mal.test' });
  verifier('destinataire non detournable',
    r.code === 200 && envois[0].to[0] === 'destinataire@exemple.test' &&
    !JSON.stringify(envois[0]).includes('attaquant@mal.test'), JSON.stringify(envois[0] && envois[0].to));

  // 3. XSS stocke dans le message (§6)
  h = reset({});
  const charge = '</div><script>alert(1)</script><img src=x onerror=alert(2)>';
  r = await appel(h, { ...VALIDE, message: 'Bonjour ' + charge + ' merci beaucoup.' });
  const html = envois[0] ? envois[0].html : '';
  verifier('XSS echappe dans l email',
    r.code === 200 &&
    html.includes('&lt;script&gt;alert(1)&lt;/script&gt;') &&
    !html.includes('<script>') && !html.includes('<img'),
    'brut=' + html.includes('<script>') + ' echappe=' + html.includes('&lt;script&gt;'));

  // 4. XSS dans le nom (sujet + html)
  h = reset({});
  r = await appel(h, { ...VALIDE, fullName: '<script>x</script>Awa' });
  verifier('XSS echappe dans le nom',
    r.code === 200 && !envois[0].html.includes('<script>x</script>'), '');

  // 5. Injection d en-tete via email (reply_to)
  h = reset({});
  r = await appel(h, { ...VALIDE, email: 'awa@exemple.test\r\nBcc: victime@mal.test' });
  verifier('injection d en-tete refusee', r.code === 400 && envois.length === 0, 'code=' + r.code);

  // 6. Consentement : chaine "true" refusee (§32)
  h = reset({});
  r = await appel(h, { ...VALIDE, consent: 'true' });
  verifier('consentement "true" (chaine) refuse', r.code === 400 && envois.length === 0, 'code=' + r.code);

  h = reset({});
  r = await appel(h, { ...VALIDE, consent: 1 });
  verifier('consentement 1 refuse', r.code === 400 && envois.length === 0, 'code=' + r.code);

  h = reset({});
  const sansConsent = { ...VALIDE }; delete sansConsent.consent;
  r = await appel(h, sansConsent);
  verifier('consentement absent refuse', r.code === 400 && envois.length === 0, 'code=' + r.code);

  // 7. Cle d injection (§5)
  h = reset({});
  r = await appel(h, { ...VALIDE, __proto__: { pollue: 1 } });
  const polluee = ({}).pollue !== undefined;
  verifier('prototype non pollue', !polluee, '');
  h = reset({});
  r = await appel(h, { ...VALIDE, $where: '1==1' });
  verifier('cle $where refusee', r.code === 400 && envois.length === 0, 'code=' + r.code);

  // 8. Liste fermee du type de projet (§4)
  h = reset({});
  r = await appel(h, { ...VALIDE, projectType: 'Autre chose inventee' });
  verifier('type de projet hors liste refuse', r.code === 400 && envois.length === 0, 'code=' + r.code);

  // 9. Champ piege (§33)
  h = reset({});
  r = await appel(h, { ...VALIDE, website: 'http://spam.test' });
  verifier('champ piege : accepte en apparence, rien envoye',
    r.code === 200 && envois.length === 0, 'code=' + r.code + ' envois=' + envois.length);

  // 10. Bornes de longueur (§27 epuisement)
  h = reset({});
  r = await appel(h, { ...VALIDE, message: 'a'.repeat(5000) });
  verifier('message trop long refuse', r.code === 400 && envois.length === 0, 'code=' + r.code);
  h = reset({});
  r = await appel(h, { ...VALIDE, fullName: 'a'.repeat(300) });
  verifier('nom trop long refuse', r.code === 400 && envois.length === 0, 'code=' + r.code);
  h = reset({});
  r = await appel(h, { ...VALIDE, phone: 'DROP TABLE utilisateurs;' });
  verifier('telephone non numerique refuse', r.code === 400 && envois.length === 0, 'code=' + r.code);

  // 11. Limite de debit par IP (§9)
  h = reset({});
  let codes = [];
  for (let i = 0; i < 7; i++) codes.push((await appel(h, { ...VALIDE }, { ip: '9.9.9.9' })).code);
  verifier('limite par IP atteinte au 6e envoi',
    codes.slice(0, 5).every((c) => c === 200) && codes[5] === 429 && codes[6] === 429, codes.join(','));

  // 12. Configuration absente = fail-closed (§1)
  h = reset({ cle: '' });
  r = await appel(h, { ...VALIDE });
  verifier('cle absente : 503, aucun envoi', r.code === 503 && envois.length === 0, 'code=' + r.code);
  h = reset({ to: '' });
  r = await appel(h, { ...VALIDE });
  verifier('destinataire absent : 503', r.code === 503 && envois.length === 0, 'code=' + r.code);

  // 13. Methode
  h = reset({});
  r = await appel(h, { ...VALIDE }, { method: 'GET' });
  verifier('GET refuse', r.code === 405 && envois.length === 0, 'code=' + r.code);

  // 14. Pas de fuite d information dans la reponse (§10)
  h = reset({});
  r = await appel(h, { ...VALIDE });
  verifier('reponse sans detail interne',
    JSON.stringify(r.corps) === '{"ok":true}', JSON.stringify(r.corps));
  verifier('no-store positionne', r.entetes['Cache-Control'] === 'no-store', r.entetes['Cache-Control']);

  const ko = resultats.filter((x) => !x.ok);
  for (const x of resultats) console.log((x.ok ? '  OK   ' : '  ECHEC') + '  ' + x.nom + (x.ok ? '' : '   [' + x.detail + ']'));
  console.log('\n' + (resultats.length - ko.length) + '/' + resultats.length + ' tests passes');
  process.exit(ko.length ? 1 : 0);
})();
