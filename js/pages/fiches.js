// Fiches d'une séquence : préparation de séquence, contrat sommatif, puis pour chaque séance sa fiche de déroulement
// et son contrat formatif. Sans séquence choisie : liste des séquences de chaque matière.
import { db } from '../api.js';
import { boutonAnnuler } from '../annuler.js';
import { h, vider, champ, erreur, heures, ajusterTout, imprimer, confirmer, toast, fenetre, coursMobilises, ressourcesSeance } from '../ui.js';
import { dessinerContrat, moyenne, niveau, arrondi, sur20 } from './contrat.js';
import { telecharger, nomFichier, exportSequence } from '../echange.js';
import { qrSVG, liensLibelles } from '../qr.js';
import { bandeauCreation } from './contratsLibres.js';
import { boutonIA, champs, aEcrire, resume } from '../ia.js';
import { voitDoc, nonPartage, boutonPartageDoc } from '../partageDocs.js';
import { chargerEntete, infosModifiables } from '../entetes.js';
import { lundi } from '../pilotage.js';

// anciens intitulés proposés par défaut : retirés (les phases se rédigent entièrement)
const PHASES_ANCIENNES = ['Lancement (contexte, objectifs)', 'Découverte / recherche', 'Structuration (synthèse)', 'Application / entraînement', 'Évaluation et bilan'];
const NB_PHASES = 5;
const COLS_PHASES = [['phase', 'Phase'], ['activite', 'Tâche proposée'], ['enseignant', 'Activité de l’enseignant'],
  ['eleves', 'Activité des élèves'], ['duree', 'Durée']];
const idPhase = () => 'p' + Math.random().toString(36).slice(2, 9);
const phaseVide = () => ({ id: idPhase(), phase: '', activite: '', enseignant: '', eleves: '', duree: '', liens: '' });
// intitulé saisi sans son numéro (« 2. Découverte » → « Découverte ») ; intitulés par défaut d'avant effacés
// numéro affiché d'une séance (« 2.3 », ou « hors séquence »)
// date de chaque séance d'après la progression : jour du cours de la matière (script 66, sinon lundi) dans la
// 1re semaine où la séance est placée. Map id de séance → Date
async function datesSeances(P, m) {
  const r = new Map(); if (!P || !m) return r;
  const cs = await db.lire('progression_cases', `promotion_id=eq.${P.id}&matiere_id=eq.${m.id}&order=semaine`).catch(() => []);
  for (const c of cs) for (const id of [c.seance_id, c.seance2_id, c.seance3_id, c.seance4_id]) {
    if (!id || r.has(id)) continue;
    const d = lundi(P.annee_debut, c.semaine); d.setDate(d.getDate() + ((Number(m.jour_cours) || 1) - 1)); r.set(id, d);
  }
  return r;
}
// évaluations formatives : le jour de chaque séance, en fin de séance, 20 minutes (une ligne par séance, date de la progression)
const REGLE_FORMATIVE = 'Évaluations formatives : le jour de chaque séance, en fin de séance (20 minutes), sur les critères de la fiche contrat formative.';
const lignesFormatives = (seances, num, dates, m) => seances.map((x) => {
  const d = dates.get(x.id);
  const quand = !d ? 'date à fixer dans la progression' : m?.jour_cours ? d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : 'semaine du ' + d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  return `Séance ${num(x)}${x.titre ? ' · ' + x.titre : ''} : ${quand}, en fin de séance, 20 min`;
});
// fiche de déroulement : évaluation formative de la séance (date de la progression)
const ligneFormativeSeance = (x, dates, m) => {
  const d = dates.get(x.id);
  const quand = !d ? 'le jour de la séance' : m?.jour_cours ? 'le jour de la séance (' + d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) + ')' : 'le jour de la séance (semaine du ' + d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) + ')';
  return `Évaluation formative : ${quand}, en fin de séance, 20 minutes, sur les critères de la fiche contrat formative de la séance.`;
};
// texte saisi des modalités, sans l'ancien texte proposé automatiquement (désormais affiché à part, toujours à jour)
const nettoyerModalites = (t) => String(t || '').split('\n')
  .filter((l) => !/^Évaluations formatives : à la fin de chaque séance/.test(l) && !/^- Séance .*: évaluation formative en fin de séance \(20 min\)\s*$/.test(l)).join('\n').trim();

// codes (compétences ou savoirs) de toutes les séances, sans doublon, dans l'ordre du référentiel
const unionCodes = (seances, col, liste) => { const o = new Map((liste || []).map((c, i) => [c.code, i])); return [...new Set(seances.flatMap((x) => x[col] || []))].sort((a, b) => (o.get(a) ?? 1e6) - (o.get(b) ?? 1e6) || String(a).localeCompare(String(b))); };
export const numSeance = (sq, x) => (sq.hors ? 'hors séquence' : `${sq.numero}.${x.numero}`);
const sansNumero = (t) => { const v = String(t || '').replace(/^\s*\d+\s*[.)-]?\s*/, ''); return PHASES_ANCIENNES.includes(v.trim()) ? '' : v; };

export async function pageFiches(zone, arg, ctx) {
  let [sid, onglet = 'preparation'] = String(arg || '').split(':');
  if (!sid || !/^(\d+|h-\d+)$/.test(sid)) return index(zone, ctx, MODES[sid] ? sid : 'preparation');
  // séance hors séquence (« h-12 ») : une pseudo-séquence qui ne contient qu'elle
  const libre = sid.startsWith('h-') ? (await db.lire('seances', `id=eq.${sid.slice(2)}`))[0] : null;
  if (sid.startsWith('h-') && !libre) { vider(zone, h('p', {}, 'Séance hors séquence introuvable (elle a peut-être été supprimée).')); return; }
  const sq = libre ? { id: sid, hors: true, seance: libre, numero: 'HS', intitule: 'Séance hors séquence', objectif: '', matiere_id: libre.matiere_id, promotion_id: libre.promotion_id }
    : (await db.lire('sequences', `id=eq.${sid}`))[0];
  if (!sq) { vider(zone, h('p', {}, 'Séquence introuvable.')); return; }
  if (libre && (onglet === 'preparation' || onglet === 'deroulement')) onglet = `seance-${libre.id}`;
  if (libre && (onglet === 'sommatif' || onglet === 'formatifs')) onglet = `formatif-${libre.id}`;
  const m = ctx.matieres.find((x) => x.id === sq.matiere_id);
  const ref = await ctx.referentiel();
  const modif = ctx.peutMatiere(m.id);
  const modifSeance = ctx.enseigne(m.id);   // le séquençage (prérequis, ressources) : enseignants de la matière
  const [seances, toutes, eleves, fs] = await Promise.all([
    libre ? [libre] : db.lire('seances', `sequence_id=eq.${sq.id}&order=numero`),
    libre ? [] : db.lire('sequences', `matiere_id=eq.${m.id}&promotion_id=eq.${sq.promotion_id}&order=numero`),
    db.lire('eleves', `promotion_id=eq.${sq.promotion_id}`),
    libre ? [] : db.lire('fiches_sequence', `sequence_id=eq.${sq.id}`)]);
  const actifs = eleves.filter((e) => !e.arret), app = actifs.filter((e) => e.statut === 'Apprenti').length;
  const effectif = `${actifs.length} élèves (${app} apprentis · ${actifs.length - app} scolaires${actifs.some((e) => e.redoublant) ? ` · dont ${actifs.filter((e) => e.redoublant).length} redoublant(s)` : ""})`;
  const profs = ctx.enseignantsDe(m.id).join(', ') || '—';
  const promo = ctx.promotions.find((p) => p.id === sq.promotion_id)?.libelle || '';
  const remplies = seances.filter((x) => x.titre || x.objectif_inter);
  const volume = `${remplies.length} séance(s) · ${heures(remplies.reduce((a, x) => a + (Number(x.duree) || 0), 0)) || '0 h'}`;
  const ficheSeq = fs[0] || {};
  const lien = (o) => `#/fiches/${sq.id}:${o}`;
  const premiereSeance = seances[0] ? `seance-${seances[0].id}` : 'preparation';
  // onglets génériques (depuis le menu) : première fiche de déroulement / premier contrat formatif de la séquence
  if (onglet === 'deroulement') onglet = premiereSeance;
  if (onglet === 'formatifs') onglet = seances[0] ? `formatif-${seances[0].id}` : 'sommatif';
  const RE_SEANCE = /^(seance|formatif|avant|apres)-/;
  const idSeance = RE_SEANCE.test(onglet) ? onglet.split('-')[1] : null;
  // trois onglets : fiche de préparation · fiches de déroulement (une par séance) · fiches contrats (sommatif + formatifs)
  const groupe = onglet === 'preparation' || !onglet ? 'preparation' : onglet.startsWith('seance-') || onglet.startsWith('avant-') || onglet.startsWith('apres-') ? 'deroulement' : 'contrats';
  const sousOnglets = () => {
    if (libre) return null;
    const tab = (k, t, titre = '') => h('a', { href: lien(k), class: k === onglet ? 'actif' : '', title: titre }, t);
    if (groupe === 'deroulement') return h('nav', { class: 'sous-onglets ecran' }, h('span', { class: 'lib-sous' }, 'Fiches de déroulement :'), seances.map((x) => tab(`seance-${x.id}`, [`Séance ${numSeance(sq, x)}`, h('span', { class: 'etat-fiche ' + (remplie.has(x.id) ? 'pleine' : 'vide'), title: remplie.has(x.id) ? 'Fiche commencée' : 'Fiche vide' }, remplie.has(x.id) ? '✓' : '○')], x.titre || '')));
    if (groupe === 'contrats') return h('nav', { class: 'sous-onglets ecran' }, h('span', { class: 'lib-sous' }, 'Fiche contrat sommatif :'), tab('sommatif', `Séquence ${sq.numero}`),
      h('span', { class: 'lib-sous sep' }, 'Fiches contrats formatifs :'),
      seances.map((x) => tab(`formatif-${x.id}`, [`Séance ${numSeance(sq, x)}`, h('span', { class: 'etat-fiche ' + (contratRedige.has(x.id) ? 'pleine' : 'vide') }, contratRedige.has(x.id) ? '✓' : '○')],
        `Fiche contrat formatif · séance ${numSeance(sq, x)}${x.titre ? ' · ' + x.titre : ''}${contratRedige.has(x.id) ? '' : ' · aucun critère rédigé'}`)));
    return null;
  };

  // fiches de déroulement commencées (phases ou rubriques remplies) : ✓ / ○ sur les onglets
  const remplie = new Set(libre || !seances.length ? [] : (await db.lire('fiches_seance', `seance_id=in.(${seances.map((x) => x.id).join(',')})`).catch(() => []))
    .filter((f) => (Array.isArray(f.phases) && f.phases.some((p) => p.phase || p.activite || p.enseignant || p.eleves)) || f.evaluation || f.bilan).map((f) => f.seance_id));
  const prepaRemplie = ['modalites', 'ressources', 'prerequis'].some((k) => String(ficheSeq[k] || '').trim());
  // contrats formatifs avec au moins un critère rédigé
  const contratRedige = new Set();
  if (!libre && seances.length && groupe === 'contrats') {
    try {
      const cs = await db.lire('contrats', `type=eq.formatif&seance_id=in.(${seances.map((x) => x.id).join(',')})`);
      const ks = cs.length ? await db.lire('criteres', `contrat_id=in.(${cs.map((c) => c.id).join(',')})&actif=is.true`) : [];
      for (const c of cs) if (ks.some((k) => k.contrat_id === c.id && String(k.texte || '').trim())) contratRedige.add(c.seance_id);
    } catch { /* simple indicateur */ }
  }
  // séance précédente / suivante (fiche de déroulement ou contrat formatif), en passant d'une séquence à l'autre
  const naviSeances = () => {
    if (!idSeance) return null;
    const i = seances.findIndex((x) => String(x.id) === idSeance);
    const pref = onglet.split('-')[0] === 'formatif' ? 'formatif' : 'seance';
    const qi = toutes.findIndex((s) => s.id === sq.id);
    const prec = i > 0 ? { href: lien(`${pref}-${seances[i - 1].id}`), t: `Séance ${numSeance(sq, seances[i - 1])}` } : !libre && qi > 0 ? { href: `#/fiches/${toutes[qi - 1].id}:${pref === 'formatif' ? 'formatifs' : 'deroulement'}`, t: `Séquence ${toutes[qi - 1].numero}` } : null;
    const suiv = i >= 0 && i < seances.length - 1 ? { href: lien(`${pref}-${seances[i + 1].id}`), t: `Séance ${numSeance(sq, seances[i + 1])}` } : !libre && qi >= 0 && qi < toutes.length - 1 ? { href: `#/fiches/${toutes[qi + 1].id}:${pref === 'formatif' ? 'formatifs' : 'deroulement'}`, t: `Séquence ${toutes[qi + 1].numero}` } : null;
    if (!prec && !suiv) return null;
    return h('div', { class: 'navi-seances ecran' },
      prec ? h('a', { class: 'btn petit', href: prec.href, title: 'Précédente' }, '◀  ' + prec.t) : h('span', {}),
      suiv ? h('a', { class: 'btn petit', href: suiv.href, title: 'Suivante' }, suiv.t + '  ▶') : h('span', {}));
  };

  // ------------------------------------------------------------------------------------- en-tête et onglets
  const onglets = libre ? [[`seance-${libre.id}`, '📝  Fiche de déroulement', 'deroulement'], [`formatif-${libre.id}`, '✅  Fiche contrat formatif', 'contrats']]
    : [['preparation', `📋  Fiche de préparation ${prepaRemplie ? '✓' : '○'}`, 'preparation'], [premiereSeance, `📝  Fiches de déroulement (${seances.length})`, 'deroulement'],
      ['sommatif', `✅  Fiches contrats (${seances.length + 1})`, 'contrats']];
  // contrats de la séquence sans date d'évaluation
  let sansDate = [];
  if (!libre) {
    try {
      const cs = [...await db.lire('contrats', `type=eq.sommatif&sequence_id=eq.${sq.id}`),
        ...(seances.length ? await db.lire('contrats', `type=eq.formatif&seance_id=in.(${seances.map((x) => x.id).join(',')})`) : [])];
      sansDate = cs.filter((c) => !c.date_eval).map((c) => (c.type === 'sommatif' ? { lib: 'sommatif', o: 'sommatif' } : { lib: numSeance(sq, seances.find((x) => x.id === c.seance_id) || { numero: '?' }), o: 'formatif-' + c.seance_id }));
    } catch { /* simple rappel */ }
  }
  const ongletLib = groupe === 'preparation' ? 'Fiche de préparation' : groupe === 'deroulement' ? 'Fiche de déroulement' : 'Fiches contrats';
  const seanceCourante = idSeance ? seances.find((x) => String(x.id) === idSeance) : null;
  // document affiché (partage, script 57)
  const docCourant = (() => {
    const base = { m: m.id, promo: sq.promotion_id, sequence_id: libre ? null : sq.id };
    if (groupe === 'preparation') return { ...base, type: 'preparation', cle: 'preparation:S' + sq.id, libelle: `fiche de préparation · séquence ${sq.numero}` };
    if (onglet === 'sommatif') return { ...base, type: 'contrat', cle: 'contrat:S' + sq.id, libelle: `fiche contrat sommatif · séquence ${sq.numero}` };
    const x = seanceCourante || seances[0];
    if (!x) return { ...base, type: 'preparation', cle: 'preparation:S' + sq.id, libelle: `fiche de préparation · séquence ${sq.numero}` };
    return groupe === 'deroulement' ? { ...base, type: 'deroulement', cle: 'deroulement:X' + x.id, libelle: `fiche de déroulement · séance ${numSeance(sq, x)}` }
      : { ...base, type: 'contrat', cle: 'contrat:X' + x.id, libelle: `fiche contrat formatif · séance ${numSeance(sq, x)}` };
  })();
  const placePartage = h('span', {});
  boutonPartageDoc(ctx, m, docCourant, (ok) => ok && pageFiches(zone, arg, ctx)).then((b) => b && placePartage.replaceWith(b)).catch(() => {});
  vider(zone,
    h('nav', { class: 'ariane-fiches ecran', 'aria-label': 'Fil d’Ariane' },
      h('a', { href: '#/fiches/' + (groupe === 'contrats' ? 'formatifs' : groupe) }, 'Documents pédagogiques'), ' › ',
      h('a', { href: libre ? '#/seances-hors' : '#/sequencage/' + m.id }, m.nom), ' › ',
      libre ? h('span', {}, 'Séance hors séquence') : h('a', { href: lien('preparation') }, `Séquence ${sq.numero}`),
      seanceCourante && !libre ? [' › ', h('span', {}, `Séance ${numSeance(sq, seanceCourante)}`)] : null,
      ' › ', h('b', {}, ongletLib)),
    h('header', { class: 'entete-page ecran' },
      h('div', {}, h('h1', {}, h('span', { class: 'pastille', style: { background: m.couleur } }), libre ? `Séance hors séquence · ${libre.titre || 'sans titre'}` : `Séquence ${sq.numero} · ${sq.intitule || 'sans intitulé'}`),
        h('p', { class: 'sous-titre' }, `${m.nom}  ·  Promotion ${promo}  ·  ${volume}`)),
      h('div', { class: 'actions-page' },
        libre ? null : h('select', { class: 'champ choix-mat', onchange: (e) => { location.hash = `#/fiches/${e.target.value}:${groupe === 'deroulement' ? 'deroulement' : onglet === 'sommatif' ? 'sommatif' : onglet.startsWith('formatif') ? 'formatifs' : 'preparation'}`; } },
          toutes.map((s) => h('option', { value: s.id, selected: s.id === sq.id }, `Séquence ${s.numero} · ${s.intitule || 'sans intitulé'}`))),
        modif ? boutonAnnuler(ctx, 'fiches') : null,
        placePartage,
        h('button', { class: 'btn', onclick: () => imprimer('A4 portrait') }, '🖶  Imprimer'),
        ctx.estAdmin() || ctx.enseigne(m.id) || ctx.profil?.role === 'lecture' ? h('button', { class: 'btn', onclick: () => menuTelecharger() }, '⬇  Télécharger') : null,
        libre && modif ? h('button', { class: 'btn', onclick: async () => { const { modifierSeanceLibre } = await import('./seancesLibres.js'); if (await modifierSeanceLibre(ctx, libre)) pageFiches(zone, arg, ctx); } }, '✎  Modifier la séance') : null,
        libre ? h('a', { class: 'btn', href: '#/seances-hors' }, '☰  Séances hors séquence') : h('a', { class: 'btn', href: '#/sequencage/' + m.id }, 'Séquençage'))),
    h('nav', { class: 'onglets ecran' }, onglets.map(([k, t, g]) => h('a', { href: lien(k), class: g === groupe ? 'actif' : '' }, t))),
    sousOnglets(),
    naviSeances(),
    sansDate.length && modif ? h('p', { class: 'rappel-dates ecran' }, `📅 ${sansDate.length} fiche(s) contrat sans date d’évaluation : `,
      sansDate.map((d, i) => [i ? ', ' : '', h('a', { href: lien(d.o) }, d.lib)])) : null,
    !modif ? h('p', { class: 'badge-lecture ecran' }, 'Consultation seule : vous n’enseignez pas cette matière.') : null,
    h('div', { id: 'fiche' }, h('div', { class: 'chargement' }, 'Chargement…')));
  const fiche = zone.querySelector('#fiche');
  // mémoires de navigation : retour au séquençage sur cette séance, et « reprendre » depuis la liste des fiches
  try {
    if (!libre) sessionStorage.setItem('pilotage-scbh-retour-seq', JSON.stringify({ m: m.id, seance: idSeance ? Number(idSeance) : null, seq: sq.id }));
    localStorage.setItem('pilotage-scbh-derniere-fiche-' + ctx.promo.id, JSON.stringify({ hash: location.hash, lib: (libre ? `Séance hors séquence · ${libre.titre || ''}` : `Séquence ${sq.numero} · ${sq.intitule || 'sans intitulé'}`) + (idSeance && !libre ? ` · séance ${numSeance(sq, seances.find((x) => String(x.id) === idSeance) || { numero: '?' })}` : ''), mat: m.nom }));
  } catch { /* sans stockage */ }

  const entete = (titre, sous) => h('div', { class: 'tete-fiche', style: { '--couleur': m.couleur } },
    h('img', { src: 'img/logo.jpg', alt: '' }), h('div', {}, h('h2', {}, titre), h('p', {}, sous)));
  const info = (lib, val) => h('div', { class: 'info' }, h('span', { class: 'lib' }, lib), h('span', { class: 'val' }, val));
  // en-tête modifiable à la main pour ce document seulement (script 64)
  const infosDoc = async (cle) => infosModifiables({ cle, valeurs: await chargerEntete(cle), modif, promotion_id: ctx.promo.id, matiere_id: m.id });
  const zoneTexte = (lib, valeur, enregistrer, aide = '') => h('div', { class: 'rubrique' }, h('h3', {}, lib),
    champ(valeur || '', enregistrer, { multi: true, lecture: !modif, placeholder: modif ? aide || 'À compléter' : '' }));
  const codes = (liste, index) => (liste || []).length ? h('div', { class: 'codes-fiche' }, liste.map((c) => h('div', {}, h('b', {}, c), ' ', index[c]?.libelle || ''))) : h('span', { class: 'gris' }, '—');

  // ------------------------------------------------------------------------------------- remplir avec une IA (contexte commun)
  // aucune donnée d'élève : seulement l'effectif global (nombre de scolaires et d'apprentis)
  const libCodes = (liste, index) => (liste || []).map((c) => `${c} (${index[c]?.libelle || '?'})`).join(' ; ') || '—';
  const contexteSequence = () => `Matière : ${m.nom} · promotion ${promo} · ${actifs.length} étudiants (${app} apprentis, ${actifs.length - app} scolaires).
${libre ? 'Séance hors séquence (cas particulier, en dehors du séquençage)' : `Séquence ${sq.numero} : ${sq.intitule || '(sans intitulé)'}
Objectif principal : ${sq.objectif || '—'}`}
Séances${libre ? '' : ' de la séquence'} :
${seances.map((x) => `- Séance ${numSeance(sq, x)} · ${x.titre || 'sans titre'} · ${x.duree ? x.duree + ' h' : 'durée ?'} · objectif intermédiaire : ${x.objectif_inter || '—'}`
  + `${x.objectifs_ops ? '\n  objectifs opérationnels : ' + x.objectifs_ops.replace(/\n/g, ' / ') : ''}\n  compétences : ${libCodes(x.competences, ref.comp)}\n  savoirs : ${libCodes(x.savoirs, ref.sav)}`
  + `${coursMobilises(x) ? '\n  cours mobilisés : ' + coursMobilises(x).replace(/\n/g, ' / ') : ''}`).join('\n') || '(aucune)'}`;

  // ------------------------------------------------------------------------------------- préparation de séquence
  async function preparation() {
    const info = await infosDoc('preparation:' + sq.id);
    const maj = (col) => (v) => db.enregistrer('fiches_sequence', [{ sequence_id: sq.id, [col]: v }], 'sequence_id');
    // modalités d'évaluation proposées : une évaluation formative de 20 min à la fin de chaque séance
    // modalités : évaluations formatives automatiques (séquençage + progression) ; le texte saisi = les autres modalités
    const datesP = await datesSeances(ctx.promo, m);
    const autresModalites = nettoyerModalites(ficheSeq.modalites);
    if (modif && autresModalites !== String(ficheSeq.modalites || '').trim()) {
      try { await maj('modalites')(autresModalites); ficheSeq.modalites = autresModalites; } catch { /* lecture seule */ }
    }
    const RUB = [      ['prerequis', 'Prérequis', 'Prérequis nécessaires (savoirs et savoir-faire, une ligne par prérequis)'],
      ['modalites', 'Modalités d’évaluation', 'Autres modalités d’évaluation : évaluation sommative (forme, moment, critères principaux)… Les évaluations formatives sont déjà fixées : le jour de chaque séance, en fin de séance, 20 minutes (ne pas les répéter)'],
      ['ressources', 'Ressources', 'Ressources et supports (documents, logiciels, matériel, normes, DTU, sites de référence)']];
    const ia = modif ? boutonIA(() => ({
      titre: `Fiche de préparation · séquence ${sq.numero}`,
      demande: async () => `DOCUMENT À REMPLIR : la fiche de préparation de la séquence ${sq.numero}.\n${contexteSequence()}\n\nContenu actuel de la fiche :\n${RUB.map(([k, n]) => `${n} : ${ficheSeq[k] ? ficheSeq[k].replace(/\n/g, ' / ') : '(vide)'}`).join('\n')}\n\n`
        + `TÂCHE : rédige les rubriques de la fiche de préparation de cette séquence :\n${RUB.map(([, n, d]) => `- ${n} : ${d}`).join('\n')}`,
      format: `=== FICHE ===\n${RUB.map(([, n]) => `${n} :\n…`).join('\n')}\n=== FIN ===`,
      lire: (B) => {
        const f = B.find((x) => x.nom === 'FICHE'); if (!f) return null;
        const c = champs(f.corps, Object.fromEntries(RUB.map(([k, n]) => [k, [n, n.replace(/ .*/, '')]])));
        const items = RUB.filter(([k]) => c[k]).map(([k, n]) => ({ cle: k, titre: n, detail: resume(c[k]) + (ficheSeq[k] ? ' (rubrique déjà remplie)' : '') }));
        return { items, data: c };
      },
      appliquer: async (c, coches, remplacer) => {
        const patch = { sequence_id: sq.id };
        for (const [k] of RUB) if (coches.has(k) && aEcrire(ficheSeq[k], c[k], remplacer)) patch[k] = c[k];
        const n = Object.keys(patch).length - 1;
        if (n) { await db.enregistrer('fiches_sequence', [patch], 'sequence_id'); Object.assign(ficheSeq, patch); }
        preparation();
        return n ? `${n} rubrique(s) remplie(s)` : 'Rien à remplir : les rubriques étaient déjà remplies (cochez « Remplacer »)';
      },
    })) : null;
    vider(fiche, ia ? h('div', { class: 'barre-ia ecran' }, ia, h('span', { class: 'aide' }, 'Rédiger cette fiche avec l’IA de votre choix, à partir du séquençage.')) : null, h('article', { class: 'feuille' },
      entete('FICHE DE PRÉPARATION DE SÉQUENCE', `Séquence ${sq.numero} · ${sq.intitule || ''}`),
      h('div', { class: 'grille-infos' }, info('Matière', m.nom), info('Enseignant', profs), info('Promotion', promo), info('Effectif', effectif),
        info('Volume', volume)),
      h('div', { class: 'rubrique' }, h('h3', {}, 'Objectif principal'), h('p', { class: 'fort' }, sq.objectif || '—')),
      // compétences et savoirs associés visés : ceux des séances (séquençage), détaillés avec leur libellé
      h('div', { class: 'rubrique' }, h('h3', {}, 'Compétences visées'), codes(unionCodes(seances, 'competences', ref.competences), ref.comp),
        h('p', { class: 'aide ecran' }, 'Reprises des séances du séquençage : à modifier dans le séquençage.')),
      h('div', { class: 'rubrique' }, h('h3', {}, 'Savoirs associés'), codes(unionCodes(seances, 'savoirs', ref.savoirs), ref.sav)),
      zoneTexte('Prérequis', ficheSeq.prerequis, maj('prerequis')),
      h('div', { class: 'rubrique' }, h('h3', {}, 'Séances de la séquence'),
        h('table', { class: 'table-fiche auto' }, h('thead', {}, h('tr', {}, ['N°', 'Séance', 'Durée', 'Objectif intermédiaire', 'Compétences', 'Savoirs'].map((t) => h('th', {}, t)))),
          h('tbody', {}, seances.map((x) => h('tr', {}, h('td', { class: 'num' }, `${numSeance(sq, x)}`), h('td', { class: 'fort' }, x.titre),
            h('td', { class: 'centre' }, heures(x.duree == null ? null : Number(x.duree))), h('td', {}, x.objectif_inter),
            h('td', { class: 'petit' }, (x.competences || []).join(' ')), h('td', { class: 'petit' }, (x.savoirs || []).join(' '))))))),
      h('div', { class: 'rubrique' }, h('h3', {}, 'Modalités d’évaluation'),
        h('p', { class: 'fort' }, REGLE_FORMATIVE),
        seances.length ? h('ul', { class: 'liste-formatives auto-seq' }, lignesFormatives(seances, (x) => numSeance(sq, x), datesP, m).map((l) => h('li', {}, l))) : null,
        h('p', { class: 'aide ecran' }, 'Dates reprises de la progression (jour du cours de la matière : bouton ⏱ de la progression).'),
        champ(ficheSeq.modalites || '', maj('modalites'), { multi: true, lecture: !modif, placeholder: modif ? 'Autres modalités : évaluation sommative en fin de séquence (forme, durée, critères)…' : '' })),
      zoneTexte('Ressources et supports', ficheSeq.ressources, maj('ressources')),
      zoneTexte('Bilan de la séquence', ficheSeq.bilan, maj('bilan'), 'Après la séquence : ce qui a fonctionné, à améliorer…')));
    ajusterTout(fiche);
  }

  // ------------------------------------------------------------------------------------- contrat sommatif
  async function sommatif() {
    const info = await infosDoc('sommatif:' + sq.id);
    const corps = h('div', {});
    vider(fiche, h('article', { class: 'feuille large' },
      entete('FICHE CONTRAT SOMMATIF', `Séquence ${sq.numero} · ${sq.intitule || ''}`),
      h('div', { class: 'grille-infos' }, info('Matière', m.nom), info('Enseignant', profs), info('Promotion', promo), info('Effectif', effectif)),
      h('div', { class: 'rubrique' }, h('h3', {}, 'Objectif principal'), h('p', { class: 'fort' }, sq.objectif || '—')), corps));
    await dessinerContrat(corps, { type: 'sommatif', id: sq.id, modif, ctx, contexteIA: contexteSequence,
      titreGroupe: (g) => ({ code: g, libelle: ref.comp[g]?.libelle || '' }) });
  }

  // ------------------------------------------------------------------------------------- séance : déroulement + contrat formatif
  async function seance(x) {
    const info = await infosDoc('deroulement:' + x.id);
    const f = (await db.lire('fiches_seance', `seance_id=eq.${x.id}`))[0] || {};
    // date du travail préparatoire déduite de la progression : jour du cours de la matière (script 66, sinon lundi)
    // dans la 1re semaine où la séance est placée ; null si la séance n'est pas placée
    x._autoAvant = null;
    const datesFormative = await datesSeances(ctx.promo, m);
    try {
      // cases de la matière (90 semaines au plus), filtrées ici : la séance peut être en 1re, 2e, 3e ou 4e position
      const cs = (await db.lire('progression_cases', `promotion_id=eq.${ctx.promo.id}&matiere_id=eq.${m.id}&order=semaine`))
        .filter((c) => [c.seance_id, c.seance2_id, c.seance3_id, c.seance4_id].includes(x.id));
      if (cs.length) {
        const d = lundi(ctx.promo.annee_debut, cs[0].semaine); d.setDate(d.getDate() + ((Number(m.jour_cours) || 1) - 1));
        x._autoAvant = { date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, jourConnu: !!m.jour_cours };
      }
    } catch { /* progression illisible : pas de date automatique */ }
    const maj = (col) => (v) => db.enregistrer('fiches_seance', [{ seance_id: x.id, [col]: v }], 'seance_id');
    const sansId = Array.isArray(f.phases) && f.phases.some((p) => !p.id);
    let phases = Array.isArray(f.phases) && f.phases.length ? f.phases.map((p) => ({ ...phaseVide(), ...p, phase: sansNumero(p.phase), id: p.id || idPhase() }))
      : Array.from({ length: NB_PHASES }, phaseVide);
    const sauverPhases = () => db.enregistrer('fiches_seance', [{ seance_id: x.id, phases }], 'seance_id');
    if (sansId && modif) sauverPhases().catch(() => {});
    // liens et QR codes d'une phase (lignes « Titre : adresse » dans phases[i].liens) : vignettes en bas de la case, bouton à côté du titre
    const liensPhase = (i) => {
      const cartes = h('div', { class: 'qr-liens liens-phase' });
      const maj = () => { vider(cartes, liensLibelles(phases[i].liens).map(({ url, lib }) => h('div', { class: 'qr-carte' },
        h('a', { class: 'qr-lien', href: url, target: '_blank', rel: 'noopener', title: 'Ouvrir le lien' }, lib ? h('b', {}, lib) : null, qrSVG(url, 72), h('span', {}, url)),
        modif ? h('button', { class: 'qr-retirer ecran', type: 'button', title: 'Retirer ce lien', onclick: async () => {
          if (!(await confirmer('Retirer le lien', `Retirer ce lien (et son QR code) de la phase ?\n${url}`, 'Retirer'))) return;
          const court = url.replace(/^https:\/\/(?=www\.)/i, '');
          phases[i] = { ...phases[i], liens: String(phases[i].liens || '').split('\n').filter((l) => !(l.includes(url) || l.includes(court))).join('\n') };
          try { await sauverPhases(); maj(); } catch (e) { erreur(e); }
        } }, '✖') : null))); cartes.classList.toggle('vide', !cartes.children.length); };
      const bouton = modif ? h('button', { class: 'ajout-lien-phase ecran', type: 'button', title: 'Ajouter un lien vers une ressource du net, avec son QR code', onclick: async () => {
        const r = await dialogueLien(); if (!r) return;
        const v = String(phases[i].liens || '').replace(/\s+$/, '');
        phases[i] = { ...phases[i], liens: (v ? v + '\n' : '') + (r.t ? `${r.t} : ` : '') + r.u };
        try { await sauverPhases(); maj(); } catch (e) { erreur(e); }
      } }, '＋ lien / QR code') : null;
      maj();
      return { cartes, bouton };
    };
    const tablePhases = h('tbody', {});
    // insertion d'une phase vide à la position n (0 = en tête)
    const inserer = async (n) => { phases.splice(n, 0, phaseVide()); try { await sauverPhases(); dessinerPhases(); } catch (e) { erreur(e); } };
    const ligneInsertion = (n) => h('tr', { class: 'ligne-insertion ecran' }, h('td', { colspan: 3 },
      h('button', { class: 'inserer-phase', type: 'button', title: n === 0 ? 'Insérer une phase au début' : `Insérer une phase entre la phase ${n} et la phase ${n + 1}`, onclick: () => inserer(n) }, '＋ insérer une phase ici')));
    // une phase = deux lignes : à gauche n°, durée et ✖ ; l'intitulé ; la tâche sur toute la largeur, puis activité de l'enseignant | activité des élèves
    const dessinerPhases = () => {
      const c = (i, k, opts = {}) => champ(phases[i][k] || '', async (v) => { phases[i] = { ...phases[i], [k]: v }; await sauverPhases(); if (k === 'duree') majTotalPhases(); },
        { multi: k !== 'duree', lecture: !modif, ...opts });
      const lignes = [];
      phases.forEach((p, i) => {
        if (modif && i > 0) lignes.push(ligneInsertion(i));
        const L = liensPhase(i);
        lignes.push(
          h('tr', { class: 'ligne-phase', 'data-phase': i },
            h('td', { class: 'num-phase', rowspan: 3 },
              modif ? h('span', { class: 'poignee poignee-phase ecran', draggable: 'true', title: 'Glisser pour déplacer la phase',
                ondragstart: (e) => { phaseGlissee = i; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', 'phase-' + i); } catch { /* ancien navigateur */ } } }, '⠿') : null,
              h('span', { class: 'lib-num' }, 'Phase'), h('span', { class: 'n' }, i + 1),
              h('span', { class: 'lib-duree' }, 'durée'), c(i, 'duree', { placeholder: modif ? '…' : '', classe: 'duree-phase' }),
              modif ? h('button', { class: 'icone petit retirer-phase ecran', title: 'Retirer cette phase', onclick: async () => {
                if ((p.activite || p.enseignant || p.eleves || p.phase) && !(await confirmer('Retirer la phase', `Retirer la phase ${i + 1}${p.phase ? ' « ' + p.phase + ' »' : ''} et son contenu ?`, 'Retirer'))) return;
                phases.splice(i, 1); try { await sauverPhases(); dessinerPhases(); } catch (e) { erreur(e); } } }, '✖') : null,
              modif ? h('button', { class: 'icone petit dupliquer-phase ecran', title: 'Dupliquer cette phase (copie placée juste après)', onclick: async () => {
                phases.splice(i + 1, 0, { ...phases[i], id: idPhase() }); try { await sauverPhases(); dessinerPhases(); toast(`Phase ${i + 1} dupliquée`); } catch (e) { erreur(e); } } }, '⧉') : null),
            h('td', { class: 'phase', colspan: 2 }, h('div', { class: 'ligne-intitule' },
              c(i, 'phase', { multi: false, placeholder: modif ? 'Intitulé de la phase' : '', classe: 'intitule-phase' })))),
          h('tr', { class: 'ligne-activite' },
            h('td', { class: 'activite', colspan: 2 }, h('div', { class: 'tete-cellule' }, h('span', { class: 'lib-cellule' }, 'Tâche'), L.bouton),
              c(i, 'activite', { placeholder: modif ? 'Description de la tâche : contexte, consignes, organisation, supports…' : '' }), L.cartes)),
          h('tr', { class: 'ligne-roles' },
            h('td', { class: 'enseignant' }, h('span', { class: 'lib-cellule' }, 'Activité de l’enseignant'), c(i, 'enseignant')),
            h('td', { class: 'eleves' }, h('span', { class: 'lib-cellule' }, 'Activité des élèves'), c(i, 'eleves'))));
      });
      vider(tablePhases, lignes);
      ajusterTout(tablePhases);
      majTotalPhases();
    };
    // reprendre les phases d'une autre séance de la matière (toutes promotions) dans une fiche vide
    async function reprendreDeroulement() {
      try {
        const seqs = await db.lire('sequences', `matiere_id=eq.${m.id}&order=promotion_id.desc,numero`);
        const xs = seqs.length ? await db.lire('seances', `sequence_id=in.(${seqs.map((q) => q.id).join(',')})&order=numero`) : [];
        const fs = xs.length ? await db.lire('fiches_seance', `seance_id=in.(${xs.filter((y) => y.id !== x.id).map((y) => y.id).join(',') || 0})`) : [];
        const pleines = fs.filter((f) => Array.isArray(f.phases) && f.phases.some((p) => p.phase || p.activite));
        if (!pleines.length) { toast('Aucune autre fiche de déroulement rédigée dans cette matière'); return; }
        const choix = h('select', { class: 'champ' }, pleines.map((f) => { const y = xs.find((z) => z.id === f.seance_id), q = seqs.find((z) => z.id === y?.sequence_id);
          const pr = ctx.promotions.find((p) => p.id === q?.promotion_id)?.libelle || '';
          return { f, lib: `${q?.promotion_id !== sq.promotion_id ? pr + ' · ' : ''}Séance ${q?.numero}.${y?.numero} · ${y?.titre || 'sans titre'} (${f.phases.filter((p) => p.phase || p.activite).length} phases)`, cle: (q?.promotion_id === sq.promotion_id ? 0 : 1) * 1e6 + (q?.numero || 0) * 100 + (y?.numero || 0) }; })
          .sort((a, b) => a.cle - b.cle).map((o) => h('option', { value: o.f.seance_id }, o.lib)));
        const ok = await fenetre('Reprendre le déroulement d’une autre séance', h('div', { class: 'formulaire' },
          h('label', { class: 'large' }, 'Séance dont on copie les phases', choix),
          h('p', { class: 'aide' }, 'Les phases (intitulés, durées, tâches, activités de l’enseignant et des élèves, liens) sont copiées dans cette fiche ; vous pourrez ensuite les adapter. La fiche d’origine ne change pas.')),
        [{ texte: 'Annuler', valeur: false }, { texte: '⧉  Copier les phases', classe: 'principal', valeur: true }]);
        if (!ok) return;
        const src = pleines.find((f) => String(f.seance_id) === choix.value);
        phases = src.phases.filter((p) => p.phase || p.activite || p.enseignant || p.eleves).map((p) => ({ ...phaseVide(), ...p, id: idPhase() }));
        await sauverPhases(); await seance(x); toast(`${phases.length} phase(s) reprise(s)`);
      } catch (e) { erreur(e); }
    }
    // déplacement d'une phase : on la lâche sur une autre phase (elle prend sa place)
    let phaseGlissee = null;
    const phaseSous = (e) => { const tr = e.target.closest('tr'); let t = tr; while (t && !t.dataset.phase) t = t.previousElementSibling; return t ? Number(t.dataset.phase) : null; };
    tablePhases.addEventListener('dragover', (e) => { if (phaseGlissee === null) return; const j = phaseSous(e); if (j === null) return; e.preventDefault();
      tablePhases.querySelectorAll('.cible-phase').forEach((x) => x.classList.remove('cible-phase')); tablePhases.querySelector(`tr[data-phase="${j}"]`)?.classList.add('cible-phase'); });
    tablePhases.addEventListener('dragend', () => { phaseGlissee = null; tablePhases.querySelectorAll('.cible-phase').forEach((x) => x.classList.remove('cible-phase')); });
    tablePhases.addEventListener('drop', async (e) => {
      if (phaseGlissee === null) return; e.preventDefault();
      const i = phaseGlissee, j = phaseSous(e); phaseGlissee = null;
      if (j === null || j === i) { dessinerPhases(); return; }
      const [p] = phases.splice(i, 1); phases.splice(j, 0, p);
      try { await sauverPhases(); dessinerPhases(); toast(`Phase déplacée en position ${j + 1}`); } catch (x) { erreur(x); }
    });
    // durée totale des phases comparée à la durée de la séance (« 30 min », « 1 h », « 1h30 », « 45 » = minutes)
    const totalPhases = h('p', { class: 'total-phases' });
    const enHeures = (t) => {
      const s = String(t || '').toLowerCase().replace(',', '.').trim(); if (!s) return 0;
      const hm = s.match(/(\d+(?:\.\d+)?)\s*h\s*(\d{1,2})?/); if (hm) return Number(hm[1]) + (hm[2] ? Number(hm[2]) / 60 : 0);
      const mn = s.match(/(\d+)\s*(?:min|mn|')/); if (mn) return Number(mn[1]) / 60;
      const n = parseFloat(s); return Number.isFinite(n) ? (n > 8 ? n / 60 : n) : 0;
    };
    const hm = (v) => { const t = Math.round(v * 60); return `${Math.floor(t / 60)} h${t % 60 ? ' ' + String(t % 60).padStart(2, '0') : ''}`; };
    function majTotalPhases() {
      const tot = phases.reduce((a, p) => a + enHeures(p.duree), 0), d = Number(x.duree) || 0;
      if (!tot) { vider(totalPhases, h('span', { class: 'gris' }, 'Durée des phases : à renseigner')); totalPhases.className = 'total-phases'; return; }
      const etat = !d ? '' : Math.abs(tot - d) < 0.01 ? 'ok' : tot > d ? 'depasse' : 'sous';
      totalPhases.className = 'total-phases ' + etat;
      vider(totalPhases, `Durée des phases : ${hm(tot)}`, d ? ` / ${hm(d)} de séance` : '',
        etat === 'depasse' ? ` (${hm(tot - d)} de trop)` : etat === 'sous' ? ` (il reste ${hm(d - tot)})` : etat === 'ok' ? ' ✓' : '');
    }
    const corps = h('div', {});
    const titre = `Séance ${numSeance(sq, x)} · ${x.titre || ''}`;
    // séances prérequises (séquençage), toutes matières
    const ids = (x.prerequis || []).map(Number);
    const pre = ids.length ? await db.lire('seances', `id=in.(${ids.join(',')})`) : [];
    const preSeq = pre.length ? await db.lire('sequences', `id=in.(${[...new Set(pre.map((y) => y.sequence_id))].join(',')})`) : [];
    const lignesPre = pre.map((y) => { const q = preSeq.find((z) => z.id === y.sequence_id); const mm = ctx.matieres.find((z) => z.id === q?.matiere_id);
      return { t: `${ctx.codeMat(mm)} ${q?.numero}.${y.numero} · ${y.titre || 'sans titre'}`, r: [ctx.matieres.indexOf(mm), q?.numero, y.numero] }; })
      .sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.r[2] - b.r[2]).map((l) => l.t);
    if (x.prerequis_texte) lignesPre.push(x.prerequis_texte);
    // « Matériel et ressources » = la colonne Ressources du séquençage (même séance) quand le script 42 est installé
    const partage = 'ressources' in x && modifSeance;
    const valeurF = (k) => (k === 'materiel' && 'ressources' in x ? x.ressources : f[k]);
    const CHAMPS_F = [['salle', 'Salle', 'salle ou atelier'], ['materiel', 'Matériel et ressources', 'matériel, documents, logiciels'],
      ['evaluation', 'Évaluation', 'autres vérifications des acquis pendant la séance ; l’évaluation formative est déjà fixée : en fin de séance, 20 minutes, sur la fiche contrat formative (ne pas la répéter ; prévoir la dernière phase du déroulement pour elle)'], ['differenciation', 'Différenciation', 'adaptations scolaires / apprentis, aides, approfondissements']];
    const phasesVides = () => phases.every((p) => !(p.phase || p.activite || p.enseignant || p.eleves || p.duree));
    const ia = modif ? boutonIA(() => ({
      titre: `Fiche de déroulement · séance ${numSeance(sq, x)}`,
      demande: async () => `DOCUMENT À REMPLIR : la fiche de déroulement de la séance ${numSeance(sq, x)} « ${x.titre || 'sans titre'} » (durée : ${x.duree ? x.duree + ' h' : 'non précisée'}).
Objectif intermédiaire : ${x.objectif_inter || '—'}
Objectifs opérationnels :\n${x.objectifs_ops || '—'}
Compétences : ${libCodes(x.competences, ref.comp)}
Savoirs associés : ${libCodes(x.savoirs, ref.sav)}
Cours mobilisés : ${coursMobilises(x).replace(/\n/g, ' / ') || '—'}
Ressources (séquençage) : ${ressourcesSeance(x).replace(/\n/g, ' / ') || '—'}
Prérequis (séquençage) : ${lignesPre.join(' / ') || '—'}

CONTEXTE :\n${contexteSequence()}

${phasesVides() ? 'Le déroulement est vide.' : `Déroulement actuel :\n${phases.map((p, i) => `Phase ${i + 1} · ${p.phase || '—'} (${p.duree || 'durée ?'}) : ${resume(p.activite, 200) || '—'}`).join('\n')}`}

TÂCHE : propose le déroulement détaillé de la séance en phases successives (en général 3 à 6), dont les durées additionnées correspondent à la durée de la séance ; pour chaque phase : un intitulé court, une durée (ex. 20 min), la tâche proposée (contexte, consignes, organisation, supports), l’activité de l’enseignant et l’activité des élèves. Complète aussi les rubriques de la fiche : ${CHAMPS_F.map(([, n, d]) => `${n} (${d})`).join(', ')}.`,
      format: `=== FICHE ===\n${CHAMPS_F.map(([, n]) => `${n} : …`).join('\n')}\n=== PHASE ===\nIntitulé : …\nDurée : …\nTâche : …\nActivité de l’enseignant : …\nActivité des élèves : …\n(un bloc === PHASE === par phase, dans l’ordre)\n=== FIN ===`,
      lire: (B) => {
        const items = [], data = { fiche: {}, phases: [] };
        const fb = B.find((b) => b.nom === 'FICHE');
        if (fb) {
          const c = champs(fb.corps, Object.fromEntries(CHAMPS_F.map(([k, n]) => [k, [n, n.replace(/ .*/, ''), k]])));
          for (const [k, n] of CHAMPS_F) if (c[k]) { data.fiche[k] = c[k]; items.push({ cle: 'f-' + k, titre: n, detail: resume(c[k]) + (valeurF(k) ? ' (déjà rempli)' : '') }); }
        }
        B.filter((b) => b.nom === 'PHASE').forEach((b) => {
          const c = champs(b.corps, { phase: ['Intitulé', 'Intitulé de la phase', 'Titre', 'Phase'], duree: ['Durée'], activite: ['Tâche', 'Tâches', 'Tâche proposée', 'Activité', 'Activités', 'Activité proposée'],
            enseignant: ['Activité de l’enseignant', 'Activité de l\'enseignant', 'Rôle de l’enseignant', 'Rôle de l\'enseignant', 'Rôle enseignant', 'Enseignant'], eleves: ['Activité des élèves', 'Activité des étudiants', 'Rôle des élèves', 'Rôle des étudiants', 'Élèves', 'Étudiants'] });
          if (!c.phase && !c.activite) return;
          const i = data.phases.length;
          data.phases.push({ ...phaseVide(), phase: sansNumero(c.phase || ''), duree: c.duree || '', activite: c.activite || '', enseignant: c.enseignant || '', eleves: c.eleves || '' });
          items.push({ cle: 'p-' + i, titre: `Phase ${i + 1} · ${c.phase || 'sans intitulé'}${c.duree ? ' (' + c.duree + ')' : ''}`, detail: resume(c.activite) });
        });
        return { items, data };
      },
      appliquer: async (d, coches, remplacer) => {
        const patch = { seance_id: x.id };
        for (const [k] of CHAMPS_F) if (coches.has('f-' + k) && aEcrire(valeurF(k), d.fiche[k], remplacer)) {
          if (k === 'materiel' && partage) { await db.modifier('seances', x.id, { ressources: d.fiche[k] }); x.ressources = d.fiche[k]; } else patch[k] = d.fiche[k];
        }
        const nouvelles = d.phases.filter((_, i) => coches.has('p-' + i));
        // phases : remplacent un déroulement vide (ou tout le déroulement si « Remplacer » est coché), sinon s'ajoutent à la suite
        if (nouvelles.length) {
          phases = remplacer || phasesVides() ? nouvelles : [...phases.filter((p) => p.phase || p.activite || p.enseignant || p.eleves || p.duree), ...nouvelles];
          patch.phases = phases;
        }
        if (Object.keys(patch).length > 1) await db.enregistrer('fiches_seance', [patch], 'seance_id');
        await seance(x);
        return `Fiche remplie : ${nouvelles.length} phase(s)${Object.keys(patch).filter((k) => !['seance_id', 'phases'].includes(k)).length ? ' et ' + Object.keys(patch).filter((k) => !['seance_id', 'phases'].includes(k)).length + ' rubrique(s)' : ''}`;
      },
    })) : null;
    // vider la fiche : tout ce qui a été saisi dans la fiche ; le séquençage (objectifs, compétences, savoirs, prérequis, ressources liées) ne change pas
    const viderFiche = modif ? h('button', { class: 'btn petit danger ecran', type: 'button', title: 'Effacer tout le contenu saisi dans cette fiche (les cases reprises du séquençage restent)', onclick: async () => {
      if (!(await confirmer('Vider la fiche de déroulement', `Effacer tout le contenu de la fiche de la séance ${numSeance(sq, x)} : salle, phases du déroulement, travail avant et après la séance, matériel, évaluation, différenciation, bilan et en-tête modifié ? Les cases reprises du séquençage (objectifs, compétences, savoirs, prérequis, cours et ressources liés) restent. Le bouton « Annuler » permet de revenir en arrière.`))) return;
      try {
        await db.enregistrer('fiches_seance', [{ seance_id: x.id, salle: '', prerequis: '', materiel: '', phases: [], evaluation: '', differenciation: '', bilan: '', maison_avant: null, maison_apres: null, activites: [] }], 'seance_id');
        await db.supprimer('entetes_docs', 'deroulement:' + x.id, 'cle').catch(() => {});
        toast('Fiche vidée'); await seance(x);
      } catch (e) { erreur(e); }
    } }, '🧹 Vider la fiche') : null;
    vider(fiche, ia || viderFiche ? h('div', { class: 'barre-ia ecran' }, ia, ia ? h('span', { class: 'aide' }, 'Rédiger le déroulement (phases, tâches, activités) et les rubriques avec l’IA de votre choix.') : null, viderFiche) : null,
      h('article', { class: 'feuille' },
        entete('FICHE DE DÉROULEMENT DE SÉANCE', titre),
        h('div', { class: 'grille-infos' }, info('Matière', m.nom), info('Enseignant', profs), info('Promotion', promo), info('Effectif', effectif),
          info('Séquence', libre ? 'Hors séquence' : `${sq.numero} · ${sq.intitule || ''}`), info('Durée', heures(x.duree == null ? null : Number(x.duree)) || '—'),
          h('div', { class: 'info' }, h('span', { class: 'lib' }, 'Salle / atelier'), champ(f.salle || '', maj('salle'), { lecture: !modif, placeholder: modif ? 'À compléter' : '' }))),
        h('div', { class: 'rubrique' }, h('h3', {}, 'Objectif intermédiaire'), h('p', { class: 'fort' }, x.objectif_inter || '—')),
        h('div', { class: 'rubrique' }, h('h3', {}, 'Objectifs opérationnels'), h('p', { class: 'pre' }, x.objectifs_ops || '—')),
        h('div', { class: 'rubrique' }, h('h3', {}, 'Cours mobilisés'), h('p', { class: 'pre' }, coursMobilises(x) || '—')),
        h('div', { class: 'deux' }, h('div', { class: 'rubrique' }, h('h3', {}, 'Compétences'), codes(x.competences, ref.comp)),
          h('div', { class: 'rubrique' }, h('h3', {}, 'Savoirs associés'), codes(x.savoirs, ref.sav))),
        h('div', { class: 'deux' },
          h('div', { class: 'rubrique' }, h('h3', {}, 'Prérequis'), h('p', { class: 'pre auto-seq' }, [...lignesPre, ...(f.prerequis ? [f.prerequis] : [])].join('\n') || '—'),
            h('p', { class: 'aide ecran' }, 'Repris du séquençage (séances prérequises et autres prérequis) : à modifier dans le séquençage.')),
          rubriqueRessources(x, f)),
        cadreMaison(x, f, 'avant'),
        h('div', { class: 'rubrique' }, h('h3', {}, 'Déroulement'),
          h('table', { class: 'table-fiche phases' }, h('colgroup', {}, h('col', { class: 'c-num' }), h('col', { class: 'c-ens' }), h('col', { class: 'c-elv' })),
            h('thead', {}, h('tr', {}, h('th', { class: 'num-phase' }, ''), h('th', { colspan: 2 }, 'Intitulé de la phase · tâche · activité de l’enseignant et des élèves'))), tablePhases), totalPhases,
          modif ? h('div', { class: 'ajout-phases ecran' },
            h('button', { class: 'btn petit', onclick: () => inserer(0) }, '＋ phase au début'),
            h('button', { class: 'btn petit', onclick: () => inserer(phases.length) }, '＋ phase à la fin'),
            phasesVides() ? h('button', { class: 'btn petit', title: 'Copier ici les phases d’une autre séance (de cette promotion ou d’une précédente)', onclick: reprendreDeroulement }, '⧉ Reprendre le déroulement de…') : null,
            h('span', { class: 'aide' }, 'ou « ＋ insérer une phase ici » entre deux phases.')) : null),
        cadreMaison(x, f, 'apres'),
        h('div', { class: 'rubrique' }, h('h3', {}, 'Évaluation'), h('p', { class: 'fort' }, ligneFormativeSeance(x, datesFormative, m)),
          champ(f.evaluation || '', maj('evaluation'), { multi: true, lecture: !modif, placeholder: modif ? 'Autres vérifications des acquis pendant la séance…' : '' })),
        zoneTexte('Différenciation scolaires / apprentis', f.differenciation, maj('differenciation')),
        zoneTexte('Bilan de séance / remédiation', f.bilan, maj('bilan'), 'Après la séance…')),
      h('p', { class: 'aide ecran' }, libre ? 'La fiche contrat formatif de cette séance est dans l’onglet « Fiche contrat formatif ».' : 'La fiche contrat formatif de cette séance est dans l’onglet « Fiches contrats ».'));
    dessinerPhases();
    ajusterTout(fiche);
  }

  // « Matériel et ressources » : même contenu que la colonne Ressources du séquençage (documents de Mes ressources diverses
  // cochés + saisie libre) ; modifier ici modifie le séquençage (et le partage aux élèves des documents Nuage)
  function rubriqueRessources(x, f) {
    if (!('ressources' in x)) return zoneTexte('Matériel et ressources', f.materiel, (v) => db.enregistrer('fiches_seance', [{ seance_id: x.id, materiel: v }], 'seance_id'));
    const zone = h('div', { class: 'rubrique' });
    const docs = () => (x.cours_lies || []).filter((c) => c.espace === 'divers');
    const dessinerR = () => vider(zone, h('h3', {}, 'Matériel et ressources'),
      docs().length ? h('div', { class: 'cours-lies docs-ressources' }, docs().map((c) => h('div', { class: 'ligne-cours-lie' },
        h('a', { class: 'cours-lie', href: '#/divers/l-' + c.id, title: 'Ouvrir la fiche du document' }, '📄 ' + c.titre),
        modifSeance ? h('button', { class: 'icone petit ecran retirer-ressource', type: 'button', title: 'Retirer cette ressource de la séance (le document reste dans « Mes ressources »)',
          onclick: async () => {
            const avant = x.cours_lies || [], apres = avant.filter((d) => !(d.espace === 'divers' && d.id === c.id));
            try { await db.modifier('seances', x.id, { cours_lies: apres }); x.cours_lies = apres; toast('Ressource retirée de la séance'); dessinerR(); ajusterTout(zone); }
            catch (e) { erreur(e); }
          } }, '✖') : null))) : null,
      champ(x.ressources || '', async (v) => { await db.modifier('seances', x.id, { ressources: v }); x.ressources = v; },
        { multi: true, lecture: !modifSeance, placeholder: modifSeance ? 'matériel, documents, vidéos, liens, logiciels…' : '' }),
      f.materiel ? h('p', { class: 'pre' }, f.materiel) : null,
      modifSeance ? h('button', { class: 'lien petit ecran', onclick: async () => {
        const { choisirDocuments } = await import('../choixDocuments.js');
        if (await choisirDocuments(ctx, ref, x, 'divers')) { dessinerR(); ajusterTout(zone); }
      } }, docs().length ? '✎ ressources de la liste' : '＋ depuis mes ressources') : null,
      h('p', { class: 'aide ecran' }, 'Identique à la colonne « Ressources » du séquençage : une modification ici s’y reporte (et les documents cochés sont partagés avec les élèves).'));
    dessinerR();
    return zone;
  }

  // ------------------------------------------------------------------------------------- séance : travail à la maison (option)
  const CHAMPS_MAISON = {
    avant: { col: 'maison_avant', titre: '🏠  Avant la séance : travail préparatoire à la maison (classe inversée)', ajout: '＋  Ajouter un travail préparatoire avant la séance (classe inversée)',
      echeance: 'À faire pour le', rubriques: [
        ['objectif', 'Objectif du travail préparatoire', 'Ce que l’élève doit avoir découvert ou compris en arrivant en classe…'],
        ['consignes', 'Travail demandé', '1. Regarder la vidéo…\n2. Lire le document…\n3. Répondre aux questions…'],
        ['ressources', 'Ressources (vidéos, documents, liens)', 'Liens (https://…), pages du manuel, documents déposés sur l’ENT… Un QR code est créé pour chaque lien.']] },
    apres: { col: 'maison_apres', titre: '📚  Après la séance : travail à la maison (devoirs)', ajout: '＋  Ajouter un travail à la maison après la séance (devoirs)',
      echeance: 'À rendre le', rubriques: [
        ['consignes', 'Travail demandé', 'Exercices, recherche, rédaction, révision…'],
        ['ressources', 'Ressources (documents, liens)', 'Documents, pages du manuel, liens (https://…)… Un QR code est créé pour chaque lien.'],
        ['rendu', 'Modalités de rendu', 'Sur papier, dépôt sur l’ENT, par mail…'],
        ['correction', 'Correction / évaluation', 'Correction en classe, notation, critères…']] },
  };
  // feuille élève d'un travail à la maison (A4 portrait) : téléchargée en PDF ou envoyée à l'imprimante
  async function sortieMaison(x, cle, o, mode) {
    try {
      toast(mode === 'pdf' ? 'Préparation du PDF…' : 'Préparation de l’impression…');
      const [{ chargerOutils, creerPDF }] = await Promise.all([import('../pdf.js')]);
      await chargerOutils();
      const logo = await fetch('img/logo.jpg').then((r) => r.arrayBuffer()).catch(() => null);
      const avant = cle === 'avant', dt = (v) => (v ? new Date(v + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '');
      const R = (titre, texte) => ({ t: 'rubrique', titre, texte });
      const rub = avant ? [['objectif', 'Objectif'], ['consignes', 'Travail demandé'], ['ressources', 'Ressources']]
        : [['consignes', 'Travail demandé'], ['ressources', 'Ressources'], ['rendu', 'Modalités de rendu'], ['correction', 'Correction / évaluation']];
      const liens = liensLibelles(o.ressources);
      const doc = {
        fichier: nomFichier(`${ctx.codeMat(m)}_${sq.hors ? 'Hors_sequence' : 'S' + sq.numero + '.' + x.numero}_${avant ? 'travail_preparatoire' : 'travail_a_la_maison'}.pdf`),
        titre: `${avant ? 'Travail préparatoire' : 'Travail à la maison'} · séance ${numSeance(sq, x)}`,
        pied: `${m.nom} · Séance ${numSeance(sq, x)} · Promotion ${promo}`,
        blocs: [
          { t: 'titre', texte: avant ? 'TRAVAIL PRÉPARATOIRE À LA MAISON' : 'TRAVAIL À LA MAISON', sous: `${m.nom} · Séance ${numSeance(sq, x)} · ${x.titre || ''}`, couleur: avant ? '#E8893A' : '#3D84C6' },
          { t: 'infos', paires: [['Matière', m.nom], ['Enseignant', profs], [avant ? 'À faire pour le' : 'À rendre le', dt(o.echeance)], ['Durée estimée', o.duree], ['Promotion', promo], ['Séance', `${numSeance(sq, x)} · ${x.titre || ''}`]] },
          ...rub.flatMap(([k, l]) => [o[k] ? R(l, o[k]) : null, k === 'ressources' && liens.length ? { t: 'qr', liens } : null]).filter(Boolean),
          { t: 'note', texte: liens.length ? 'Scannez un QR code avec l’appareil photo de votre téléphone pour ouvrir directement la ressource.' : '' },
        ] };
      await envoyerPDF(doc, mode, { creerPDF, logo });
    } catch (e) { erreur(e); }
  }

  // cadre « travail à la maison » de la fiche de déroulement (optionnel) : avant le tableau (classe inversée) ou après (devoirs)
  // « À faire pour le » : travail préparatoire daté automatiquement d'après la progression, modifiable à la main
  function champEcheance(x, cle, o, enreg, redessiner) {
    const auto = cle === 'avant' ? x._autoAvant : null;
    const lib = h('span', { class: 'lib' }, CHAMPS_MAISON[cle].echeance);
    if (!auto) return h('div', { class: 'info' }, lib, champ(o.echeance || '', enreg('echeance'), { type: 'date', lecture: !modif }));
    const perso = !!o.echeance && o.echeance !== auto.date;
    const el = champ(perso ? o.echeance : auto.date, async (v) => { await enreg('echeance')(!v || v === auto.date ? '' : v); redessiner(); }, { type: 'date', lecture: !modif });
    const note = perso
      ? h('small', { class: 'note-echeance' }, 'modifiée à la main ', modif ? h('button', { class: 'icone petit ecran', type: 'button', title: `Revenir à la date de la progression (${new Date(auto.date + 'T12:00').toLocaleDateString('fr-FR')})`,
        onclick: async () => { try { await enreg('echeance')(''); redessiner(); } catch (e) { erreur(e); } } }, '↺') : null)
      : h('small', { class: 'note-echeance ecran' }, auto.jourConnu ? 'd’après la progression' : 'd’après la progression (lundi : réglez le jour du cours de la matière dans la progression, bouton ⏱)');
    return h('div', { class: 'info' + (perso ? ' info-perso' : '') }, lib, h('span', { class: 'val val-champ' }, el, note));
  }
  function cadreMaison(x, f, cle) {
    const C = CHAMPS_MAISON[cle];
    const zoneC = h('div', { class: 'zone-maison ' + cle });
    const dessinerC = () => {
      const o = f[C.col];
      if (!o) {
        vider(zoneC, modif ? h('button', { class: 'ajout-maison ecran', type: 'button', onclick: async () => {
          try { await db.enregistrer('fiches_seance', [{ seance_id: x.id, [C.col]: {} }], 'seance_id'); f[C.col] = {}; dessinerC(); } catch (e) { erreur(e); }
        } }, C.ajout) : null);
        return;
      }
      const enreg = (k) => async (v) => { o[k] = v; await db.enregistrer('fiches_seance', [{ seance_id: x.id, [C.col]: o }], 'seance_id'); };
      vider(zoneC, h('section', { class: 'cadre-maison ' + cle },
        h('div', { class: 'tete-maison' }, h('h3', {}, C.titre),
          h('span', { class: 'actions-maison ecran' },
            h('button', { class: 'btn petit', type: 'button', title: 'Imprimer ce travail seul (feuille A4 à distribuer aux élèves)', onclick: () => sortieMaison(x, cle, o, 'imprimer') }, '🖶  Imprimer'),
            h('button', { class: 'btn petit', type: 'button', title: 'Télécharger ce travail seul en PDF (A4)', onclick: () => sortieMaison(x, cle, o, 'pdf') }, '⬇  PDF')),
          modif ? h('button', { class: 'lien petit ecran', type: 'button', onclick: async () => {
            if (!(await confirmer('Retirer le cadre', 'Retirer ce travail à la maison et son contenu ? (« Annuler » permet de revenir en arrière.)', 'Retirer'))) return;
            try { await db.enregistrer('fiches_seance', [{ seance_id: x.id, [C.col]: null }], 'seance_id'); f[C.col] = null; dessinerC(); } catch (e) { erreur(e); }
          } }, '✖ retirer') : null),
        h('div', { class: 'grille-infos' },
          champEcheance(x, cle, o, enreg, dessinerC),
          h('div', { class: 'info' }, h('span', { class: 'lib' }, 'Durée estimée'), champ(o.duree || '', enreg('duree'), { lecture: !modif, placeholder: modif ? 'ex. 45 min' : '' }))),
        h('div', { class: 'deux' }, C.rubriques.map(([k, lib, aide]) => {
          if (k !== 'ressources') return zoneTexte(lib, o[k], enreg(k), aide);
          // ressources : les liens repris avec leur adresse et un QR code (accès direct depuis un téléphone)
          const zqr = h('div', { class: 'qr-liens' });
          const majQR = (t) => vider(zqr, liensLibelles(t).map(({ url, lib }) => h('div', { class: 'qr-carte' },
            h('a', { class: 'qr-lien', href: url, target: '_blank', rel: 'noopener', title: 'Ouvrir le lien' }, lib ? h('b', {}, lib) : null, qrSVG(url, 96), h('span', {}, url)),
            modif ? h('button', { class: 'qr-retirer ecran', type: 'button', title: 'Retirer ce lien des ressources', onclick: () => retirerLien(url) }, '✖') : null)),
          modif ? h('button', { class: 'qr-ajout ecran', type: 'button', onclick: ajouterLien }, h('span', { class: 'plus' }, '＋'), 'Ajouter un lien', h('small', {}, 'avec son QR code')) : null);
          // ajout d'un lien (titre + adresse) : une ligne « Titre : adresse » dans les ressources
          async function ajouterLien() {
            const titre = h('input', { class: 'champ', placeholder: 'ex. Vidéo de présentation' });
            const adr = h('input', { class: 'champ', type: 'url', placeholder: 'https://…' });
            const apercu = h('div', { class: 'qr-apercu' });
            adr.addEventListener('input', () => { const u = liensLibelles(adr.value.trim())[0]?.url; vider(apercu, u ? qrSVG(u, 110) : h('span', { class: 'gris' }, 'Le QR code apparaît ici')); });
            vider(apercu, h('span', { class: 'gris' }, 'Le QR code apparaît ici'));
            const r = await fenetre('Ajouter un lien et son QR code', h('div', { class: 'formulaire form-qr' },
              h('div', {}, h('label', {}, 'Titre (facultatif)', titre), h('label', {}, 'Adresse du lien', adr),
                h('p', { class: 'aide' }, 'Collez l’adresse complète (vidéo, document de l’ENT, site…). Le lien est ajouté aux ressources avec son QR code, à l’écran et dans le PDF.')), apercu),
            [{ texte: 'Annuler', valeur: null }, { texte: '＋  Ajouter', classe: 'principal', action: () => {
              let u = adr.value.trim();
              if (u && !/^(https?:\/\/|www\.)/i.test(u)) u = 'https://' + u;
              if (!liensLibelles(u).length) throw new Error('Adresse invalide : elle doit commencer par https://, http:// ou www.');
              return { u, t: titre.value.trim().replace(/:$/, '') };
            } }]);
            if (!r) return;
            const v = String(o[k] || '').replace(/\s+$/, '');
            await enreg(k)((v ? v + '\n' : '') + (r.t ? `${r.t} : ` : '') + r.u);
            dessinerC();
          }
          async function retirerLien(url) {
            if (!(await confirmer('Retirer le lien', `Retirer ce lien (et son QR code) des ressources ?\n${url}`, 'Retirer'))) return;
            const court = url.replace(/^https:\/\/(?=www\.)/i, '');
            const lignes = String(o[k] || '').split('\n').filter((l) => !(l.includes(url) || l.includes(court)));
            await enreg(k)(lignes.join('\n'));
            dessinerC();
          }
          majQR(o[k]);
          const z = zoneTexte(lib, o[k], async (v) => { await enreg(k)(v); majQR(v); }, aide);
          z.append(zqr); z.classList.add('pleine');
          return z;
        }))));
      ajusterTout(zoneC);
    };
    dessinerC();
    return zoneC;
  }

  // ------------------------------------------------------------------------------------- séance : contrat d'évaluation formative
  async function formatif(x) {
    const info = await infosDoc('formatif:' + x.id);
    const corps = h('div', {});
    const titre = `Séance ${numSeance(sq, x)} · ${x.titre || ''}`;
    vider(fiche,
      h('article', { class: 'feuille large' },
        entete('FICHE CONTRAT FORMATIF', titre),
        h('div', { class: 'grille-infos' }, info('Matière', m.nom), info('Enseignant', profs), info('Promotion', promo), info('Effectif', effectif)),
        h('div', { class: 'rubrique' }, h('h3', {}, 'Objectif intermédiaire évalué'), h('p', { class: 'fort' }, x.objectif_inter || '—')), corps));
    await dessinerContrat(corps, { type: 'formatif', id: x.id, modif, ctx, titreGroupe: (g) => ({ code: g, libelle: '' }),
      contexteIA: () => `Séance ${numSeance(sq, x)} « ${x.titre || 'sans titre'} » (${x.duree ? x.duree + ' h' : 'durée ?'}).\nObjectif intermédiaire évalué : ${x.objectif_inter || '—'}\n`
        + `Objectifs opérationnels :\n${x.objectifs_ops || '—'}\nCompétences : ${libCodes(x.competences, ref.comp)}\nSavoirs associés : ${libCodes(x.savoirs, ref.sav)}\n\nCONTEXTE :\n${contexteSequence()}` });
  }

  // ------------------------------------------------------------------------------------- téléchargement (PDF A4 portrait dans un .zip)
  // choix des documents : préparation et contrat sommatif de la séquence, fiche de déroulement et contrat formatif de chaque séance
  async function menuTelecharger() {
    const docs = [...(libre ? [] : [['preparation', 'Fiche de préparation de séquence', null], ['sommatif', 'Fiche contrat sommatif', null]]),
      ...seances.flatMap((x) => [[`seance-${x.id}`, `Fiche de déroulement`, x], [`formatif-${x.id}`, `Fiche contrat formatif`, x]])];
    const coche = (k) => (idSeance ? k.endsWith('-' + idSeance) : true);
    const cases = new Map(docs.map(([k]) => [k, h('input', { type: 'checkbox', checked: coche(k) })]));
    const compte = h('b', {});
    const majCompte = () => { const n = [...cases.values()].filter((c) => c.checked).length; compte.textContent = `${n} document(s) sélectionné(s)`; };
    cases.forEach((c) => c.addEventListener('change', majCompte));
    const tous = (v) => { cases.forEach((c) => { c.checked = v; }); majCompte(); };
    const ligne = (k, t) => h('label', { class: 'choix-doc' }, cases.get(k), t);
    majCompte();
    const ok = await fenetre(libre ? 'Télécharger · séance hors séquence' : `Télécharger · séquence ${sq.numero}`, h('div', { class: 'choix-telecharger' },
      h('p', { class: 'aide' }, 'Chaque document est un PDF au format A4 portrait ; l’ensemble est regroupé dans un fichier .zip.'),
      h('div', { class: 'ligne-com' }, compte, h('span', {},
        h('button', { class: 'lien petit', type: 'button', onclick: () => tous(true) }, 'tout cocher'), '  ·  ',
        h('button', { class: 'lien petit', type: 'button', onclick: () => tous(false) }, 'tout décocher'))),
      libre ? null : h('fieldset', { class: 'groupe-docs' }, h('legend', {}, `Séquence ${sq.numero} · ${sq.intitule || ''}`), ligne('preparation', 'Fiche de préparation de séquence'), ligne('sommatif', 'Fiche contrat sommatif')),
      seances.map((x) => h('fieldset', { class: 'groupe-docs' + (String(x.id) === idSeance ? ' courante' : '') },
        h('legend', {}, h('label', {}, h('input', { type: 'checkbox', checked: coche(`seance-${x.id}`) && coche(`formatif-${x.id}`), onchange: (e) => {
          [`seance-${x.id}`, `formatif-${x.id}`].forEach((k) => { cases.get(k).checked = e.target.checked; }); majCompte(); } }),
        `Séance ${numSeance(sq, x)} · ${x.titre || 'sans titre'}`)),
        ligne(`seance-${x.id}`, 'Fiche de déroulement (avec le travail à la maison)'), ligne(`formatif-${x.id}`, 'Fiche contrat formatif')))),
    [{ texte: 'Annuler', valeur: false }, { texte: '⬇  Télécharger le .zip', classe: 'principal', action: () => {
      if (![...cases.values()].some((c) => c.checked)) throw new Error('Cochez au moins un document.');
      return true;
    } }], { large: true });
    if (!ok) return;
    const choisis = docs.filter(([k]) => cases.get(k).checked);
    try {
      toast('Préparation des PDF…');
      const [{ chargerOutils, zipDePDF }] = await Promise.all([import('../pdf.js')]);
      await chargerOutils();
      const logo = await fetch('img/logo.jpg').then((r) => r.arrayBuffer()).catch(() => null);
      const modeles = await modelesSequence({ sq, m, ref, seances, actifs, effectif, profs, promo, volume }, ctx, choisis);
      const zip = await zipDePDF(modeles, logo);
      telecharger(nomFichier(libre ? `${ctx.codeMat(m)}_seance_hors_sequence_${promo}.zip` : `${ctx.codeMat(m)}_sequence${sq.numero}_${promo}.zip`), zip);
      toast(`${modeles.length} document(s) téléchargé(s)`);
    } catch (x) { erreur(x); }
  }

  if (!(await voitDoc(ctx, docCourant))) { vider(fiche, nonPartage(ctx, m)); return; }
  try {
    if (onglet === 'sommatif') await sommatif();
    else if (RE_SEANCE.test(onglet)) {
      const x = seances.find((s) => String(s.id) === onglet.split('-')[1]);
      if (!x) await preparation();
      else if (onglet.startsWith('formatif-')) await formatif(x);
      else await seance(x);
    } else await preparation();
  } catch (e) { erreur(e); throw e; }
}


// données communes aux documents d'une séquence (en-têtes des PDF)
export async function contexteSequence(sq, ctx) {
  const m = ctx.matieres.find((x) => x.id === sq.matiere_id);
  const [ref, seances, eleves] = await Promise.all([ctx.referentiel(), db.lire('seances', `sequence_id=eq.${sq.id}&order=numero`), db.lire('eleves', `promotion_id=eq.${sq.promotion_id}`)]);
  const actifs = eleves.filter((e) => !e.arret), app = actifs.filter((e) => e.statut === 'Apprenti').length;
  const remplies = seances.filter((x) => x.titre || x.objectif_inter);
  return { sq, m, ref, seances, actifs,
    effectif: `${actifs.length} élèves (${app} apprentis · ${actifs.length - app} scolaires${actifs.some((e) => e.redoublant) ? ` · dont ${actifs.filter((e) => e.redoublant).length} redoublant(s)` : ""})`,
    profs: ctx.enseignantsDe(m.id).join(', ') || '—',
    promo: ctx.promotions.find((p) => p.id === sq.promotion_id)?.libelle || '',
    volume: `${remplies.length} séance(s) · ${heures(remplies.reduce((a, x) => a + (Number(x.duree) || 0), 0)) || '0 h'}` };
}

// contenu des documents (blocs mis en page par js/pdf.js)
export async function modelesSequence(S, ctx, choisis) {
  const { sq, m, ref, seances, actifs, effectif, profs, promo, volume } = S;
  const d = await exportSequence(sq);
  const datesExport = await datesSeances(ctx.promotions.find((p) => p.id === sq.promotion_id) || ctx.promo, m);
  const elevesL = actifs.slice().sort((a, b) => a.nom.localeCompare(b.nom, 'fr') || a.prenom.localeCompare(b.prenom, 'fr'));
  const dt = (v) => (v ? new Date(v + 'T12:00').toLocaleDateString('fr-FR') : '');
  const codes = (l, idx) => (l || []).map((c) => `${c}  ${idx[c]?.libelle || ''}`).join('\n');
  const R = (titre, texte, opts = {}) => ({ t: 'rubrique', titre, texte, ...opts });
  const pied = `${m.nom} · ${sq.hors ? 'Séance hors séquence' : 'Séquence ' + sq.numero} · Promotion ${promo}`;
  const num = (n) => String(n).padStart(2, '0');
  const maison = (o, cle) => (!o ? null : { t: 'cadre', couleur: cle === 'avant' ? '#E8893A' : '#3D84C6',
    titre: cle === 'avant' ? 'Avant la séance : travail préparatoire à la maison (classe inversée)' : 'Après la séance : travail à la maison (devoirs)',
    blocs: [{ t: 'infos', paires: [[cle === 'avant' ? 'À faire pour le' : 'À rendre le', dt(o.echeance)], ['Durée estimée', o.duree]] },
      ...(cle === 'avant' ? [['objectif', 'Objectif du travail préparatoire'], ['consignes', 'Travail demandé'], ['ressources', 'Ressources']]
        : [['consignes', 'Travail demandé'], ['ressources', 'Ressources'], ['rendu', 'Modalités de rendu'], ['correction', 'Correction / évaluation']])
        .flatMap(([k, l]) => [R(l, o[k]), k === 'ressources' && liensLibelles(o[k]).length ? { t: 'qr', liens: liensLibelles(o[k]) } : null]).filter(Boolean)] });
  // contrat : critères (lignes) × élèves (colonnes), notes saisies, niveau par rubrique et note finale
  const contrat = async (type, idObjet, titre, groupeLib) => {
    const ct = (await db.lire('contrats', `type=eq.${type}&${type === 'sommatif' ? 'sequence_id' : 'seance_id'}=eq.${idObjet}`))[0];
    const ks = ct ? (await db.lire('criteres', `contrat_id=eq.${ct.id}&order=groupe_ordre,ordre,id`)).filter((k) => k.actif) : [];
    const nl = ks.length ? await db.lire('notes', `critere_id=in.(${ks.map((k) => k.id).join(',')})&order=critere_id,eleve_id`) : [];
    const notes = new Map(nl.map((n) => [`${n.critere_id}:${n.eleve_id}`, n.valeur]));
    const groupes = [...new Set(ks.map((k) => k.groupe))];
    const finale = (e) => {
      if (type === 'sommatif') { const ms = groupes.map((g) => moyenne(ks.filter((k) => k.groupe === g), notes, e.id)).filter((v) => v !== null); return ms.length ? ms.reduce((a, b) => a + b, 0) / ms.length : null; }
      return moyenne(ks, notes, e.id);
    };
    const lignes = [];
    for (const g of groupes) {
      lignes.push({ groupe: groupeLib(g) });
      ks.filter((k) => k.groupe === g).forEach((k) => lignes.push([k.texte, arrondi(Number(k.coefficient)), ...elevesL.map((e) => String(notes.get(`${k.id}:${e.id}`) || '').replace('.', ','))]));
      lignes.push({ fond: '#EFF1F0', cellules: ['Niveau (note / 5)', '', ...elevesL.map((e) => { const n = moyenne(ks.filter((k) => k.groupe === g), notes, e.id); return n === null ? '' : niveau(n).code; })] });
    }
    lignes.push({ fond: '#D9DEDC', gras: true, cellules: ['NOTE FINALE / 20', '', ...elevesL.map((e) => { const f = finale(e); return f === null ? '' : arrondi(sur20(f)); })] });
    return [{ t: 'titre', texte: `FICHE CONTRAT ${type === 'sommatif' ? 'SOMMATIF' : 'FORMATIF'}`, sous: titre, couleur: m.couleur },
      { t: 'infos', paires: [['Matière', m.nom], ['Enseignant', profs], ['Promotion', promo], ['Effectif', effectif], ['Date', dt(ct?.date_eval)], ['Forme', ct?.forme],
        ['Lieu', ct?.lieu], ['Organisation', ct?.organisation], ['Durée', ct?.duree]] },
      ks.length ? { t: 'table', taille: 7.5, teteVerticale: 2,
        colonnes: [{ titre: type === 'sommatif' ? 'Compétences et indicateurs de performance' : 'Objectifs opérationnels et critères', part: 34 }, { titre: 'Coef.', part: 5.5, centre: true },
          ...elevesL.map((e) => ({ titre: `${e.nom} ${e.prenom}`, part: Math.max(3, 62 / Math.max(1, elevesL.length)), centre: true }))], lignes }
        : R('Critères', 'Contrat pas encore créé.'),
      { t: 'note', texte: 'NA : non acquis (0 à moins de 2 / 5) · EVA : en voie d’acquisition (2 à moins de 4) · A : acquis (4 à 5) · NE : non évalué' }];
  };
  const out = [];
  for (const [k, , x] of choisis) {
    if (k === 'preparation') {
      const p = d.preparation;
      out.push({ fichier: `${num(0)}_Fiche_de_preparation_sequence_${sq.numero}.pdf`, titre: `Fiche de préparation · séquence ${sq.numero}`, pied, blocs: [
        { t: 'titre', texte: 'FICHE DE PRÉPARATION DE SÉQUENCE', sous: `Séquence ${sq.numero} · ${sq.intitule || ''}`, couleur: m.couleur },
        { t: 'infos', paires: [['Matière', m.nom], ['Enseignant', profs], ['Promotion', promo], ['Effectif', effectif], ['Volume', volume]] },
        R('Objectif principal', sq.objectif, { gras: true, gris: true }), R('Compétences visées', codes(unionCodes(seances, 'competences', ref.competences), ref.comp), { gris: true }), R('Savoirs associés', codes(unionCodes(seances, 'savoirs', ref.savoirs), ref.sav), { gris: true }), R('Prérequis', p.prerequis),
        { t: 'table', titre: 'Séances de la séquence', colonnes: [{ titre: 'N°', part: 5, gras: true }, { titre: 'Séance', part: 22, gras: true }, { titre: 'Durée', part: 7 },
          { titre: 'Objectif intermédiaire', part: 34 }, { titre: 'Compétences', part: 14 }, { titre: 'Savoirs', part: 18 }],
        lignes: seances.map((y) => [`${sq.numero}.${y.numero}`, y.titre, heures(y.duree == null ? null : Number(y.duree)), y.objectif_inter, (y.competences || []).join(' '), (y.savoirs || []).join(' ')]) },
        R('Modalités d’évaluation', [REGLE_FORMATIVE, ...lignesFormatives(seances, (y) => `${sq.numero}.${y.numero}`, datesExport, m).map((l) => '- ' + l), nettoyerModalites(p.modalites)].filter(Boolean).join('\n')), R('Ressources et supports', p.ressources), R('Bilan de la séquence', p.bilan)] });
    } else if (k === 'sommatif') {
      out.push({ fichier: `${num(1)}_Fiche_contrat_sommatif_sequence_${sq.numero}.pdf`, titre: `Fiche contrat sommatif · séquence ${sq.numero}`, pied,
        blocs: await contrat('sommatif', sq.id, `Séquence ${sq.numero} · ${sq.intitule || ''}`, (g) => `${g} · ${ref.comp[g]?.libelle || ''}`) });
    } else if (k.startsWith('seance-')) {
      const f = d.seances.find((y) => y.numero === x.numero)?.fiche || {};
      const ids = (x.prerequis || []).map(Number);
      const pre = ids.length ? await db.lire('seances', `id=in.(${ids.join(',')})`) : [];
      const preSeq = pre.length ? await db.lire('sequences', `id=in.(${[...new Set(pre.map((y) => y.sequence_id))].join(',')})`) : [];
      const lPre = pre.map((y) => { const q = preSeq.find((z) => z.id === y.sequence_id); return `${ctx.codeMat(ctx.matieres.find((z) => z.id === q?.matiere_id))} ${q?.numero}.${y.numero} · ${y.titre || ''}`; });
      if (x.prerequis_texte) lPre.push(x.prerequis_texte);
      out.push({ fichier: `${sq.hors ? 'Hors_sequence' : 'S' + sq.numero + '.' + x.numero}_a_Fiche_de_deroulement.pdf`, titre: `Fiche de déroulement · séance ${numSeance(sq, x)}`, pied, blocs: [
        { t: 'titre', texte: 'FICHE DE DÉROULEMENT DE SÉANCE', sous: `Séance ${numSeance(sq, x)} · ${x.titre || ''}`, couleur: m.couleur },
        { t: 'infos', paires: [['Matière', m.nom], ['Enseignant', profs], ['Promotion', promo], ['Effectif', effectif], ['Séquence', sq.hors ? 'Hors séquence' : `${sq.numero} · ${sq.intitule || ''}`],
          ['Durée', heures(x.duree == null ? null : Number(x.duree))], ['Salle / atelier', f.salle]] },
        R('Objectif intermédiaire', x.objectif_inter, { gras: true, gris: true }), R('Objectifs opérationnels', x.objectifs_ops, { gris: true }), R('Cours mobilisés', coursMobilises(x), { gris: true }),
        R('Compétences', codes(x.competences, ref.comp), { gris: true }), R('Savoirs associés', codes(x.savoirs, ref.sav), { gris: true }),
        R('Prérequis', [...lPre, ...(f.prerequis ? [f.prerequis] : [])].join('\n') || '—', { gris: true }), R('Matériel et ressources', [ressourcesSeance(x), f.materiel].filter((t) => t && String(t).trim()).join('\n')),
        maison(f.maison_avant, 'avant'),
        { t: 'table', titre: 'Déroulement', colonnes: [{ titre: 'Tâche', part: 52 }, { titre: 'Activité de l’enseignant', part: 24 }, { titre: 'Activité des élèves', part: 24 }],
        lignes: (f.phases || []).flatMap((p, i) => [{ groupe: `Phase ${i + 1}${p.phase ? ' · ' + p.phase : ''}${p.duree ? '   (' + p.duree + ')' : ''}` },
          [[p.activite, liensLibelles(p.liens).length ? 'Liens : voir les QR codes de la phase ' + (i + 1) : ''].filter(Boolean).join('\n\n'), p.enseignant, p.eleves]]) },
        ...(f.phases || []).flatMap((p, i) => { const l = liensLibelles(p.liens); return l.length ? [{ t: 'texte', gras: true, texte: `Phase ${i + 1}${p.phase ? ' · ' + p.phase : ''} : liens et QR codes` }, { t: 'qr', liens: l }] : []; }),
        maison(f.maison_apres, 'apres'),
        R('Évaluation', [ligneFormativeSeance(x, datesExport, m), f.evaluation].filter((t) => t && String(t).trim()).join('\n')), R('Différenciation scolaires / apprentis', f.differenciation), R('Bilan de séance / remédiation', f.bilan)].filter(Boolean) });
    } else if (k.startsWith('formatif-')) {
      out.push({ fichier: `${sq.hors ? 'Hors_sequence' : 'S' + sq.numero + '.' + x.numero}_b_Fiche_contrat_formatif.pdf`, titre: `Fiche contrat formatif · séance ${numSeance(sq, x)}`, pied,
        blocs: await contrat('formatif', x.id, `Séance ${numSeance(sq, x)} · ${x.titre || ''}`, (g) => g) });
    }
  }
  return out;
}


// ------------------------------------------------------------------------------------- liste des séquences
// documents ouverts depuis le menu « Mes documents pédagogiques » : titre de la page et onglet à ouvrir dans chaque séquence
const MODES = {
  preparation: ['Fiches de préparation de séquence', 'preparation', '📋', 'Fiches de préparation'],
  deroulement: ['Fiches de déroulement de séance', 'deroulement', '📝', 'Fiches de préparation'],
  formatifs: ['Fiches contrats formatifs', 'formatifs', '✅', 'Documents d’évaluation'],
  sommatif: ['Fiches contrats sommatifs', 'sommatif', '🏁', 'Documents d’évaluation'],
};
async function index(zone, ctx, mode = 'preparation') {
  const [titre, onglet, icone, groupe] = MODES[mode];
  const sequences = await db.lire('sequences', `promotion_id=eq.${ctx.promo.id}&order=matiere_id,numero`);
  vider(zone,
    h('header', { class: 'entete-page' }, h('div', {}, h('h1', {}, `${icone}  ${titre}`),
      h('p', { class: 'sous-titre' }, `Documents pédagogiques · ${groupe}  ·  Promotion ${ctx.promo.libelle}  ·  choisir une séquence`))),
    h('nav', { class: 'onglets' }, Object.entries(MODES).map(([k, [t, , ic]]) => h('a', { href: '#/fiches/' + k, class: k === mode ? 'actif' : '' }, `${ic}  ${t}`))),
    (() => { let d = null; try { d = JSON.parse(localStorage.getItem('pilotage-scbh-derniere-fiche-' + ctx.promo.id) || 'null'); } catch { /* sans stockage */ }
      return d?.hash ? h('a', { class: 'reprendre-fiche', href: d.hash }, '↩  Reprendre là où vous étiez : ', h('b', {}, d.lib), d.mat ? h('span', { class: 'gris' }, ' · ' + d.mat) : null) : null; })(),
    (mode === 'formatifs' || mode === 'sommatif') && ctx.matieres.some((m) => ctx.peutMatiere(m.id)) ? bandeauCreation(ctx) : null,
    mode === 'formatifs' || mode === 'sommatif' ? h('p', { class: 'aide' }, h('a', { href: '#/contrats' }, '📌 Voir tous les contrats hors séquence de la promotion →')) : null,
    mode === 'deroulement' || mode === 'formatifs' ? h('p', { class: 'aide' }, h('a', { href: '#/seances-hors' }, '🧩 Séances hors séquence (cas particuliers) : leurs fiches de déroulement et contrats formatifs →')) : null,
    h('section', { class: 'grille-matieres' }, ctx.matieres.map((m) => {
      const sq = sequences.filter((s) => s.matiere_id === m.id);
      return h('div', { class: 'carte-matiere', style: { '--couleur': m.couleur } },
        h('div', { class: 'bandeau' }, h('h3', {}, m.nom)),
        sq.length ? h('button', { class: 'btn petit classeur', title: 'Un seul PDF : page de garde, sommaire, séquençage, fiches et contrats', onclick: async () => {
          const { telechargerClasseur } = await import('../classeur.js'); await telechargerClasseur(m, ctx); } }, '📘  Classeur PDF de la matière') : null,
        sq.length ? h('ul', { class: 'liste-seq' }, sq.map((s) => h('li', {}, h('a', { href: `#/fiches/${s.id}:${onglet}` }, h('b', {}, `Séquence ${s.numero}`), ' · ', s.intitule || 'sans intitulé'))))
          : h('p', { class: 'profs' }, 'Aucune séquence pour cette promotion.'));
    })));
}


// fenêtre « ajouter un lien » : titre (facultatif) + adresse, aperçu du QR code ; renvoie { u, t } ou null
async function dialogueLien() {
  const titre = h('input', { class: 'champ', placeholder: 'ex. Vidéo de présentation' });
  const adr = h('input', { class: 'champ', type: 'url', placeholder: 'https://…' });
  const apercu = h('div', { class: 'qr-apercu' });
  adr.addEventListener('input', () => { const u = liensLibelles(adr.value.trim())[0]?.url; vider(apercu, u ? qrSVG(u, 110) : h('span', { class: 'gris' }, 'Le QR code apparaît ici')); });
  vider(apercu, h('span', { class: 'gris' }, 'Le QR code apparaît ici'));
  return fenetre('Ajouter un lien et son QR code', h('div', { class: 'formulaire form-qr' },
    h('div', {}, h('label', {}, 'Titre (facultatif)', titre), h('label', {}, 'Adresse du lien', adr),
      h('p', { class: 'aide' }, 'Collez l’adresse complète (vidéo, document de l’ENT, site…). Le lien est ajouté avec son QR code, à l’écran et dans le PDF.')), apercu),
  [{ texte: 'Annuler', valeur: null }, { texte: '＋  Ajouter', classe: 'principal', action: () => {
    let u = adr.value.trim();
    if (u && !/^(https?:\/\/|www\.)/i.test(u)) u = 'https://' + u;
    if (!liensLibelles(u).length) throw new Error('Adresse invalide : elle doit commencer par https://, http:// ou www.');
    return { u, t: titre.value.trim().replace(/:$/, '') };
  } }]);
}

// PDF d'une fiche : téléchargé, ou chargé dans un cadre invisible puis envoyé à l'imprimante (imprimante du réseau ou « Enregistrer en PDF »)
export async function envoyerPDF(doc, mode, outils = null) {
  try {
    let creer = outils?.creerPDF, logo = outils?.logo;
    if (!creer) {
      toast(mode === 'pdf' ? 'Préparation du PDF…' : 'Préparation de l’impression…');
      const P = await import('../pdf.js?v=20261113'); await P.chargerOutils(); creer = P.creerPDF;   // ?v= : jamais une ancienne version gardée en cache
      logo = await fetch('img/logo.jpg').then((r) => r.arrayBuffer()).catch(() => null);
    }
    const blob = new Blob([await creer(doc, logo)], { type: 'application/pdf' });
    if (mode === 'pdf') { telecharger(doc.fichier, blob); toast('PDF téléchargé'); return; }
    const url = URL.createObjectURL(blob);
    document.getElementById('cadre-impression')?.remove();
    const ifr = h('iframe', { id: 'cadre-impression', src: url, style: { position: 'fixed', right: '0', bottom: '0', width: '1px', height: '1px', border: '0', opacity: '0' } });
    ifr.onload = () => {
      try { ifr.contentWindow.focus(); ifr.contentWindow.print(); }
      catch { window.open(url, '_blank'); }               // navigateur qui refuse : le PDF s'ouvre dans un onglet, Ctrl+P pour imprimer
    };
    document.body.append(ifr);
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
  } catch (e) { erreur(e); }
}
