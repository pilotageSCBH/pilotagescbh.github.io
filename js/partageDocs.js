// Partage des documents pédagogiques (script 57) : fiches de préparation, de déroulement et fiches contrats.
// Privés par défaut : les enseignants de la matière, l'administrateur et les comptes « Lecture seule » voient tout ;
// les enseignants de la matière partagent un document, une séquence entière ou toute la matière avec des collègues choisis.
// Document : { m (matière), promo, sequence_id (ou null), type ('preparation' | 'deroulement' | 'contrat'), cle, libelle }
import { db } from './api.js';
import { h, fenetre, toast, erreur, vider } from './ui.js';

const TYPES = [['preparation', 'Fiches de préparation'], ['deroulement', 'Fiches de déroulement'], ['contrat', 'Fiches contrats']];
let cache = null, charge = 0;

// partages de documents (null : script 57 pas encore exécuté → tout reste visible, comme avant)
export async function partagesDocs(force = false) {
  if (!force && cache && Date.now() - charge < 30000) return cache;
  cache = await db.lire('partages_docs', 'order=id').catch(() => null); charge = Date.now();
  return cache;
}
const monEnseignant = (ctx) => ctx.enseignants.find((e) => e.profil_id === ctx.profil?.id)?.id ?? null;
const toujours = (ctx, m) => ctx.estAdmin() || ctx.enseigne(m) || ctx.profil?.role === 'lecture';

// le document est-il visible pour l'utilisateur connecté ?
export async function voitDoc(ctx, doc) {
  if (toujours(ctx, doc.m)) return true;
  const l = await partagesDocs(true); if (l === null) return true;   // toujours à jour : un collègue vient peut-être de partager
  const moi = monEnseignant(ctx);
  return l.some((p) => p.matiere_id === doc.m && (p.promotion_id == null || p.promotion_id === doc.promo) && (p.destinataire == null || p.destinataire === moi)
    && ((p.portee === 'document' && p.cle === doc.cle) || (p.portee === 'sequence' && doc.sequence_id && p.sequence_id === doc.sequence_id && (p.types || []).includes(doc.type))
      || (p.portee === 'matiere' && (p.types || []).includes(doc.type))));
}

// message à la place d'un document non partagé
export function nonPartage(ctx, m) {
  const profs = ctx.enseignantsDe ? ctx.enseignantsDe(m.id) : [];
  return h('div', { class: 'non-partage' },
    h('p', { class: 'fort' }, '🔒  Document non partagé'),
    h('p', {}, `Les enseignants de « ${m.nom} »${profs.length ? ' (' + profs.join(', ') + ')' : ''} n’ont pas partagé ce document avec vous.`),
    h('p', { class: 'aide' }, 'La progression, la couverture et la validation des compétences restent consultables.'));
}

// partages qui donnent accès à ce document
const concernent = (l, doc) => l.filter((p) => p.matiere_id === doc.m && (p.promotion_id == null || p.promotion_id === doc.promo)
  && ((p.portee === 'document' && p.cle === doc.cle) || (p.portee === 'sequence' && doc.sequence_id && p.sequence_id === doc.sequence_id && (p.types || []).includes(doc.type))
    || (p.portee === 'matiere' && (p.types || []).includes(doc.type))));

// bouton « 🔒 Privé » / « 👥 Partagé » (enseignants de la matière et administrateur)
export async function boutonPartageDoc(ctx, m, doc, apres) {
  if (!(ctx.estAdmin() || ctx.enseigne(m.id))) return null;
  const l = await partagesDocs();
  if (l === null) return null;
  const n = concernent(l, doc).length;
  return h('button', { class: 'btn' + (n ? ' partage-actif' : ''), type: 'button', title: 'Choisir avec quels collègues partager ce document (ou toute la séquence, ou toute la matière)',
    onclick: () => ouvrirPartageDoc(ctx, m, doc, apres) }, n ? '👥  Partagé' : '🔒  Privé · Partager');
}

const nomEns = (ctx, id) => (id == null ? 'toute l’équipe' : ctx.enseignants.find((e) => e.id === id)?.nom || 'enseignant');
function libPartage(ctx, p, sequences) {
  const types = (p.types || []).map((t) => TYPES.find((x) => x[0] === t)?.[1].toLowerCase()).filter(Boolean).join(', ');
  const quoi = p.portee === 'document' ? `le document « ${p.libelle || p.cle} »`
    : p.portee === 'sequence' ? `la séquence ${sequences.get(p.sequence_id)?.numero ?? '?'} (${types})` : `toute la matière (${types})`;
  return `${quoi} → ${nomEns(ctx, p.destinataire)}`;
}

export async function ouvrirPartageDoc(ctx, m, doc, apres) {
  const l = (await partagesDocs(true)) || [];
  const sequences = new Map((await db.lire('sequences', `matiere_id=eq.${m.id}&promotion_id=eq.${doc.promo}`).catch(() => [])).map((s) => [s.id, s]));
  const autres = ctx.enseignants.filter((e) => !(e.matieres || []).map(Number).includes(Number(m.id)));
  let portee = 'document';
  const types = new Set(TYPES.map(([t]) => t)), dest = new Set();
  let equipe = false;
  const zoneTypes = h('div', { class: 'types-partage' });
  const dessinerTypes = () => vider(zoneTypes, portee === 'document' ? h('p', { class: 'aide' }, `Document : ${doc.libelle}`)
    : TYPES.map(([t, lib]) => h('label', { class: 'case-partage' }, h('input', { type: 'checkbox', checked: types.has(t), onchange: (e) => (e.target.checked ? types.add(t) : types.delete(t)) }), lib)));
  const radio = (v, titre) => h('label', { class: 'choix-partage' }, h('input', { type: 'radio', name: 'portee-doc', value: v, checked: portee === v, onchange: () => { portee = v; dessinerTypes(); } }), h('b', {}, titre));
  const listeEns = h('div', { class: 'liste-partage' },
    h('label', { class: 'case-partage' }, h('input', { type: 'checkbox', onchange: (e) => { equipe = e.target.checked; listeEns.querySelectorAll('.un-ens input').forEach((x) => { x.disabled = equipe; }); } }), h('b', {}, 'Toute l’équipe')),
    autres.length ? autres.map((e) => h('label', { class: 'case-partage un-ens' }, h('input', { type: 'checkbox', onchange: (ev) => (ev.target.checked ? dest.add(e.id) : dest.delete(e.id)) }),
      e.nom + ((e.matieres || []).length ? '  ·  ' + e.matieres.map((id) => ctx.matieres.find((x) => x.id === Number(id))?.nom).filter(Boolean).join(', ') : '')))
      : h('p', { class: 'aide' }, 'Aucun autre enseignant dans l’équipe.'));
  const enPlace = l.filter((p) => p.matiere_id === m.id && (p.promotion_id == null || p.promotion_id === doc.promo));
  const zoneEnPlace = h('div', {});
  const dessinerEnPlace = () => vider(zoneEnPlace, enPlace.length ? [h('h3', { class: 'titre-partage' }, `Partages en place (${m.nom})`),
    h('ul', { class: 'liste-elements' }, enPlace.map((p) => h('li', {}, libPartage(ctx, p, sequences), ' ',
      h('button', { class: 'lien petit', type: 'button', title: 'Retirer ce partage', onclick: async () => {
        try { await db.supprimer('partages_docs', p.id); enPlace.splice(enPlace.indexOf(p), 1); dessinerEnPlace(); toast('Partage retiré'); } catch (e) { erreur(e); } } }, '✖'))))]
    : h('p', { class: 'aide' }, 'Aucun partage pour l’instant : les documents de la matière sont privés (enseignants de la matière, administrateur et comptes « Lecture seule »).'));
  dessinerTypes(); dessinerEnPlace();
  const ok = await fenetre(`Partager · ${m.nom}`, h('div', { class: 'formulaire etroit' },
    h('p', { class: 'aide' }, 'Les documents pédagogiques sont privés par défaut. Choisissez ce que vous partagez, et avec qui (consultation seule).'),
    h('div', { class: 'lib-form' }, 'Quoi'),
    radio('document', `Ce document seulement (${doc.libelle})`),
    doc.sequence_id ? radio('sequence', `Toute la séquence ${sequences.get(doc.sequence_id)?.numero ?? ''}`) : null,
    radio('matiere', `Tous les documents de ${m.nom}`),
    zoneTypes,
    h('div', { class: 'lib-form' }, 'Avec qui'), listeEns, zoneEnPlace),
  [{ texte: 'Fermer', valeur: false }, { texte: 'Partager', classe: 'principal', action: async () => {
    if (!equipe && !dest.size) throw new Error('Cochez « Toute l’équipe » ou au moins un enseignant.');
    if (portee !== 'document' && !types.size) throw new Error('Cochez au moins un type de document.');
    const base = { matiere_id: m.id, promotion_id: doc.promo, portee, cle: portee === 'document' ? doc.cle : null, sequence_id: portee === 'sequence' ? doc.sequence_id : null,
      types: portee === 'document' ? [doc.type] : [...types], libelle: portee === 'document' ? doc.libelle : '' };
    await db.ajouter('partages_docs', (equipe ? [null] : [...dest]).map((d) => ({ ...base, destinataire: d })));
    await partagesDocs(true);
    toast('Partage enregistré'); return true;
  } }], { large: true });
  if (apres) apres(ok);
}
