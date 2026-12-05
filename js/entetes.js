// En-têtes des documents pédagogiques (fiches de préparation, de déroulement, fiches contrat) : les cases remplies
// automatiquement (matière, enseignant, promotion, effectif, volume, durée…) peuvent être corrigées à la main.
// La valeur saisie ne vaut que pour ce document (le séquençage ne change pas) ; « ↺ » remet la valeur automatique.
// Table entetes_docs (script 64) : une ligne par document, cle 'preparation:12', 'deroulement:34', 'contrat:56'…
import { db } from './api.js';
import { h, champ, erreur, toast } from './ui.js';

// valeurs saisies d'un document ; null si la table n'existe pas encore (script 64 non exécuté) → en-tête en lecture seule
export async function chargerEntete(cle) {
  try { const r = await db.lire('entetes_docs', `cle=eq.${encodeURIComponent(cle)}&select=valeurs`); return { ...(r[0]?.valeurs || {}) }; }
  catch { return null; }
}

// fabrique info(lib, valeurAuto) pour un document
export function infosModifiables({ cle, valeurs, modif, promotion_id = null, matiere_id = null }) {
  const sauver = () => db.enregistrer('entetes_docs', [{ cle, promotion_id, matiere_id, valeurs }], 'cle');
  return (lib, auto) => {
    const texteAuto = auto == null ? '' : String(auto);
    const perso = valeurs && Object.prototype.hasOwnProperty.call(valeurs, lib);
    if (!valeurs || !modif) return h('div', { class: 'info' + (perso ? ' info-perso' : '') }, h('span', { class: 'lib' }, lib), h('span', { class: 'val' }, perso ? valeurs[lib] : texteAuto));
    const boite = h('div', { class: 'info info-modifiable' });
    let el;
    const remettre = h('button', { class: 'icone petit ecran remettre-auto', type: 'button', title: `Remettre la valeur automatique : ${texteAuto || '(vide)'}`,
      onclick: async () => {
        const avant = valeurs[lib]; delete valeurs[lib];
        try { await sauver(); el.value = texteAuto; el.dataset.initial = texteAuto; marquer(); toast('Valeur automatique remise'); }
        catch (e) { valeurs[lib] = avant; erreur(e); }
      } }, '↺');
    const marquer = () => { const p = Object.prototype.hasOwnProperty.call(valeurs, lib); boite.classList.toggle('info-perso', p); remettre.hidden = !p; };
    el = champ(perso ? valeurs[lib] : texteAuto, async (v) => {
      const t = String(v ?? '').trim(), avant = valeurs[lib], avait = Object.prototype.hasOwnProperty.call(valeurs, lib);
      if (!t || t === texteAuto) delete valeurs[lib]; else valeurs[lib] = t;
      try { await sauver(); } catch (e) { if (avait) valeurs[lib] = avant; else delete valeurs[lib]; throw e; }
      marquer();
    }, { placeholder: texteAuto || 'À compléter' });
    el.title = 'Rempli automatiquement ; vous pouvez le modifier pour ce document seulement';
    boite.append(h('span', { class: 'lib' }, lib), h('span', { class: 'val val-champ' }, el, remettre));
    marquer();
    return boite;
  };
}
