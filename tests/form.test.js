'use strict';
const fs = require('fs'), path = require('path');
const page = fs.readFileSync(path.resolve(process.cwd(), process.argv[2] || 'contact/index.html'), 'utf8');

const deb = page.indexOf("const f=document.querySelector('form');");
const fin = page.indexOf('finally{b.disabled=false;b.innerHTML=lib}});', deb);
if (deb < 0 || fin < 0) { console.error('gestionnaire introuvable'); process.exit(2); }
const code = page.slice(deb, fin + 'finally{b.disabled=false;b.innerHTML=lib}});'.length);

const VALIDE = { fullName: 'Awa Diop', phone: '+221 77 123 45 67', email: 'awa@exemple.test',
  projectType: 'Chambre froide', location: 'Dakar', budget: '',
  message: 'Projet de chambre froide pour un entrepot.', website: '', consent: true };

function scenario(reponse, champs) {
  const vals = { ...VALIDE, ...champs };
  const elements = {};
  for (const k of Object.keys(vals)) elements[k] = k === 'consent' ? { checked: vals[k] } : { value: vals[k] };
  const statut = { innerHTML: '', scrollIntoView() {} };
  const bouton = { innerHTML: '<svg/>', disabled: false, set textContent(v) { this.innerHTML = v; } };
  let envoye = null, remis = false;
  const form = { elements, reset: () => { remis = true; }, querySelector: () => bouton, addEventListener: (_, h) => { form._h = h; } };
  const document = { querySelector: () => form, getElementById: () => statut };
  const fetch = async (url, opt) => { envoye = { url, corps: JSON.parse(opt.body) };
    if (reponse instanceof Error) throw reponse;
    return { ok: reponse.ok, status: reponse.status }; };
  const fn = new Function('document', 'fetch', code + '\nreturn f._h;');
  const h = fn(document, fetch);
  return (async () => { await h({ preventDefault() {} }); return { statut: statut.innerHTML, envoye, remis, bouton }; })();
}

const res = [];
const v = (nom, ok, detail) => res.push({ nom, ok: !!ok, detail: detail || '' });

(async () => {
  let r = await scenario({ ok: true, status: 200 });
  v('succes : message positif', /bien partie/.test(r.statut), r.statut.slice(0, 90));
  v('succes : requete bien envoyee vers /api/contact', r.envoye && r.envoye.url === '/api/contact', r.envoye && r.envoye.url);
  v('succes : formulaire reinitialise', r.remis);

  r = await scenario({ ok: false, status: 503 });
  v('503 : AUCUN faux succes', !/bien partie/.test(r.statut), r.statut.slice(0, 90));
  v('503 : message d echec explicite', /n\u2019a pas abouti/.test(r.statut));
  v('503 : repli telephone propose', /\+221\u00a077\u00a0549\u00a018\u00a082|\+221 77 549 18 82/.test(r.statut));
  v('503 : repli WhatsApp propose', /wa\.me/.test(r.statut));
  v('503 : formulaire NON vide (saisie preservee)', !r.remis);

  r = await scenario({ ok: false, status: 429 });
  v('429 : message dedie, pas de faux succes', /Trop de demandes/.test(r.statut) && !/bien partie/.test(r.statut));

  r = await scenario(new Error('reseau coupe'));
  v('panne reseau : AUCUN faux succes', !/bien partie/.test(r.statut), r.statut.slice(0, 90));
  v('panne reseau : repli propose', /wa\.me/.test(r.statut));

  r = await scenario({ ok: true, status: 200 }, { consent: false });
  v('consentement non coche : rien n est envoye', r.envoye === null && /champs obligatoires/.test(r.statut));

  r = await scenario({ ok: true, status: 200 }, { message: '' });
  v('champ requis vide : rien n est envoye', r.envoye === null);

  r = await scenario({ ok: true, status: 200 });
  v('bouton reactive apres envoi', r.bouton.disabled === false);

  const ko = res.filter((x) => !x.ok);
  for (const x of res) console.log((x.ok ? '  OK   ' : '  ECHEC') + '  ' + x.nom + (x.ok ? '' : '   [' + x.detail + ']'));
  console.log('\n' + (res.length - ko.length) + '/' + res.length + ' tests passes');
  process.exit(ko.length ? 1 : 0);
})();
