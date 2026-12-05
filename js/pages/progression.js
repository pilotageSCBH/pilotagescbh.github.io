// Progression : calendrier des deux années de la promotion (90 semaines).
// Par semaine : vacances / autres, apprentis ; par jour : évènement ; par matière : séance (ou texte libre) et note.
// Les séances se déplacent par glisser-déposer : les autres séances de la matière se décalent (semaines de cours seulement).
import { db } from '../api.js';
import { boutonAnnuler, TABLES as TABLES_ANNULER } from '../annuler.js';
import { h, vider, toast, erreur, fenetre, confirmer, imprimer, dateFr, heures } from '../ui.js';
import { ouvrirCahier } from '../cahier.js';
const JOURS_COURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];   // jour du cours d'une matière (script 66)

const SEM_AN = 45;
const VACANCES = ['Vacances', 'Epreuves', 'Stage'];
const APPRENTIS = ['Présents', 'PFMP'];
const EVENEMENTS = ['Férié / pont', 'Sortie scolaire', 'Épreuve'];
const JOURS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const CLE_AN = 'pilotage-scbh-progression-annee', CLE_MAT = 'pilotage-scbh-progression-matiere', CLE_VUE = 'pilotage-scbh-progression-vue';
const lire = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const ecrire = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sans stockage */ } };

// opts.eleve : { donnees, ouvrir(seanceId) } → même calendrier, en lecture seule, pour l'espace élève
export async function pageProgression(zone, arg, ctx, opts = {}) {
  const eleve = opts.eleve || null;
  const P = ctx.promo, Y = P.annee_debut;
  const ref = await ctx.referentiel();
  let annee = Number(lire(CLE_AN, '0')) === 1 ? 1 : 0;
  let vue = !eleve && lire(CLE_VUE, 'tableau') === 'frise' ? 'frise' : 'tableau';   // élève : tableau seulement
  let filtre = arg && ctx.matieres.some((m) => String(m.id) === String(arg)) ? String(arg) : lire(CLE_MAT, 'toutes');
  if (filtre !== 'toutes' && !ctx.matieres.some((m) => String(m.id) === filtre)) filtre = 'toutes';
  const calendrierModifiable = !eleve && ctx.peutEcrire();                // tout compte qui peut modifier (pas « lecture seule »)

  // ------------------------------------------------------------------------------------- données
  let semaines, jours, cases, seances, sequences, commentaires, faites = null;
  // jusqu'à 4 séances la même semaine (script 53 ; avant : 2)
  const COLS = ['seance_id', 'seance2_id', 'seance3_id', 'seance4_id'];
  let maxSeances = 4;
  const idsCase = (c) => (c ? COLS.map((k) => c[k]).filter(Boolean) : []);
  const versCols = (ids) => Object.fromEntries(COLS.slice(0, maxSeances).map((k, i) => [k, ids[i] ?? null]));
  // durées (script 54) : durée de chaque séance dans la semaine { id: heures } et durée du créneau de la matière
  let avecDurees = false;
  // autres éléments de la semaine (script 56) : évaluation, CCF, examen blanc, texte libre — nom, durée, description
  let avecElements = false;
  const TYPES_EL = { evaluation: ['📝', 'Évaluation'], ccf: ['🎓', 'CCF'], examen: ['📋', 'Examen blanc'], texte: ['✎', 'Texte libre'] };
  const elementsDe = (c) => (Array.isArray(c?.elements) ? c.elements : []);
  const dureeElements = (c) => elementsDe(c).reduce((t, e) => t + (Number(e.duree) || 0), 0);
  const libElement = (e) => `${TYPES_EL[e.type]?.[1] || 'Élément'}${e.nom && e.nom !== TYPES_EL[e.type]?.[1] ? ' : ' + e.nom : ''}`;
  const dureesDe = (c) => (c?.durees && typeof c.durees === 'object' ? c.durees : {});
  const garderDurees = (d, ids) => Object.fromEntries(Object.entries(d).filter(([k]) => ids.includes(Number(k))));
  const avecD = (ligne, d) => (avecDurees ? { ...ligne, durees: d } : ligne);
  const memesDurees = (a, b) => { const k = (o) => Object.keys(o).sort().map((x) => x + ':' + Number(o[x])).join(','); return k(a) === k(b); };
  const DEMI = [0.5, 0.916667, ...Array.from({ length: 15 }, (_, k) => (k + 2) / 2)], HEURES = [1, 2, 3, 4, 5, 6, 7, 8];
  // heures déjà placées pour une séance, hors semaine w
  const placeAilleurs = (m, id, w) => [...cases.values()].filter((c) => c.matiere_id === m.id && c.semaine !== w && idsCase(c).includes(id))
    .reduce((t, c) => t + (Number(dureesDe(c)[id]) || 0), 0);
  async function charger() {
    if (eleve) {
      const d = eleve.donnees;
      commentaires = new Map();
      semaines = new Map((d.semaines || []).map((x) => [x.semaine, x]));
      jours = new Map((d.jours || []).map((x) => [x.jour, x.evenement]));
      cases = new Map((d.cases || []).map((x) => [`${x.matiere_id}:${x.semaine}`, x]));
      maxSeances = (d.cases || []).some((x) => 'seance3_id' in x) ? 4 : 2;
      avecElements = (d.cases || []).some((x) => 'elements' in x);
      sequences = new Map((d.sequences || []).map((x) => [x.id, x]));
      seances = new Map((d.seances || []).filter((x) => sequences.has(x.sequence_id) || (x.sequence_id == null && x.matiere_id)).map((x) => [x.id, { ...x, seq: sequences.get(x.sequence_id) || seqHors(x) }]));
      return;
    }
    const [s, j, c, sq] = await Promise.all([
      db.lire('progression_semaines', `promotion_id=eq.${P.id}`), db.lire('progression_jours', `promotion_id=eq.${P.id}`),
      db.lire('progression_cases', `promotion_id=eq.${P.id}`), db.lire('sequences', `promotion_id=eq.${P.id}&order=matiere_id,numero`)]);
    const [se, co, , libres] = await Promise.all([
      sq.length ? db.lire('seances', `sequence_id=in.(${sq.map((x) => x.id).join(',')})&order=numero`) : [],
      db.lire('commentaires', `promotion_id=eq.${P.id}&order=cree_le`).catch(() => []),
      db.lire('seances_realisees', `promotion_id=eq.${P.id}`).then((l) => { faites = new Map(l.map((r) => [r.seance_id, r])); }).catch(() => { faites = null; }),
      db.lire('seances', `promotion_id=eq.${P.id}&sequence_id=is.null&order=matiere_id,numero`).catch(() => [])]);   // séances hors séquence (script 41)
    commentaires = new Map();
    for (const x of co) commentaires.set(x.seance_id, (commentaires.get(x.seance_id) || []).concat(x));
    semaines = new Map(s.map((x) => [x.semaine, x]));
    jours = new Map(j.map((x) => [x.jour, x.evenement]));
    cases = new Map(c.map((x) => [`${x.matiere_id}:${x.semaine}`, x]));
    maxSeances = c.length ? ('seance3_id' in c[0] ? 4 : 2) : await db.lire('progression_cases', 'select=seance3_id&limit=1').then(() => 4).catch(() => 2);
    avecDurees = c.length ? 'durees' in c[0] : await db.lire('progression_cases', 'select=durees&limit=1').then(() => true).catch(() => false);
    avecElements = c.length ? 'elements' in c[0] : await db.lire('progression_cases', 'select=elements&limit=1').then(() => true).catch(() => false);
    sequences = new Map(sq.map((x) => [x.id, x]));
    seances = new Map(se.map((x) => [x.id, { ...x, seq: sequences.get(x.sequence_id) }]));
    // séances hors séquence : placées comme les autres, numérotées « HS.n », fiche dans #/fiches/h-ID
    for (const x of libres || []) seances.set(x.id, { ...x, seq: seqHors(x) });
  }
  // une pseudo-séquence « Hors séquence » par matière (regroupe ses séances dans les listes)
  const horsMat = new Map();
  const seqHors = (x) => { if (!horsMat.has(x.matiere_id)) horsMat.set(x.matiere_id, { id: 'hs-' + x.matiere_id, numero: 'HS', intitule: 'Hors séquence', matiere_id: x.matiere_id, hors: true }); return horsMat.get(x.matiere_id); };
  const libSeq = (sq) => (sq.hors ? 'Hors séquence' : `Séquence ${sq.numero}${sq.intitule ? ' · ' + sq.intitule : ''}`);
  const seancesDe = (m) => [...seances.values()].filter((x) => x.seq.matiere_id === m.id)
    .sort((a, b) => (a.seq.hors ? 1e6 : a.seq.numero) - (b.seq.hors ? 1e6 : b.seq.numero) || a.numero - b.numero);
  const num = (x) => `${x.seq.numero}.${x.numero}`;
  // prérequis (antériorités) : chaque séance prérequise doit commencer une semaine AVANT la séance
  const debutDe = (id) => { let d = null; for (const c of cases.values()) if (idsCase(c).includes(id) && (d === null || c.semaine < d)) d = c.semaine; return d; };
  // séances placées d'une matière (1re et 2e séance des cases)
  const placeesDe = (m) => new Set([...cases.values()].filter((c) => c.matiere_id === m.id).flatMap(idsCase));
  // 2e, 3e et 4e séances de la semaine (la 1re : seanceDe)
  const autresDe = (m, w) => { const c = caseDe(m, w); return c?.seance_id ? idsCase(c).slice(1).map((id) => seances.get(id)).filter(Boolean) : []; };
  const etiq = (y) => `${ctx.codeMat(ctx.matieres.find((z) => z.id === y.seq.matiere_id))} ${num(y)}`;
  function etatPrerequis(x) {
    const d = debutDe(x.id);
    return (x.prerequis || []).map((i) => seances.get(Number(i))).filter(Boolean).map((y) => {
      const dy = debutDe(y.id);
      return { y, dy, ok: dy !== null && d !== null && dy < d };
    });
  }
  const problemes = (x) => etatPrerequis(x).filter((p) => !p.ok);
  const enCours = (w) => !(semaines.get(w)?.vacances);
  const caseDe = (m, w) => cases.get(`${m.id}:${w}`);
  const seanceDe = (m, w) => { const c = caseDe(m, w); return c?.seance_id ? seances.get(c.seance_id) : null; };
  const cleDe = (m, w) => { const c = caseDe(m, w); if (!c) return ''; if (c.seance_id && seances.has(c.seance_id)) return 's' + idsCase(c).filter((id) => seances.has(id)).join('+'); return c.texte ? 't' + c.texte : ''; };

  // ------------------------------------------------------------------------------------- dates
  function lundi(w) {
    const d = new Date(Y + Math.floor(w / SEM_AN), 8, 1);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * (w % SEM_AN));
    return d;
  }
  const jourDe = (w, k) => { const d = lundi(w); d.setDate(d.getDate() + k); return d; };
  const jj = (d) => String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0');
  function semaineIso(d0) {
    const d = new Date(Date.UTC(d0.getFullYear(), d0.getMonth(), d0.getDate()));
    d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
    return Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
  }
  const libSemaine = (w) => `S${semaineIso(lundi(w))} (${jj(lundi(w))} → ${jj(jourDe(w, 4))})`;

  // ------------------------------------------------------------------------------------- enregistrements
  async function enregistrerCases(m, lignes) {
    if (!lignes.length) return;
    const r = await db.enregistrer('progression_cases', lignes.map((l) => ({ promotion_id: P.id, matiere_id: m.id, ...l })), 'promotion_id,matiere_id,semaine');
    for (const x of r || []) cases.set(`${x.matiere_id}:${x.semaine}`, x);
  }
  async function majSemaine(w, champ, v) {
    const r = await db.enregistrer('progression_semaines', [{ promotion_id: P.id, semaine: w, [champ]: v }], 'promotion_id,semaine');
    semaines.set(w, r[0]);
  }
  async function majJour(j, v) {
    await db.enregistrer('progression_jours', [{ promotion_id: P.id, jour: j, evenement: v }], 'promotion_id,jour');
    jours.set(j, v);
  }

  // valeurs des semaines de cours d'une matière, puis réécriture des seules semaines qui changent
  function semainesCours() { const t = []; for (let w = 0; w < 2 * SEM_AN; w++) if (enCours(w)) t.push(w); return t; }
  const contenu = (cle) => { if (cle.startsWith('s')) return { ...versCols(cle.slice(1).split('+').map(Number)), texte: '' };
    return { ...versCols([]), texte: cle ? cle.slice(1) : '' }; };
  async function appliquer(m, T, avant, apres, message) {
    try {
      const final = respecterVerrous(m, T, avant, apres);
      // les durées suivent les séances : la n-ième semaine d'une séance garde la durée de sa n-ième semaine d'avant
      const file = new Map();
      T.forEach((w) => { const c = caseDe(m, w), d = dureesDe(c); for (const id of idsCase(c)) file.set(id, (file.get(id) || []).concat(d[id] ?? null)); });
      const lignes = [];
      T.forEach((w, i) => {
        const ids = final[i].startsWith('s') ? final[i].slice(1).split('+').map(Number) : [];
        const d = {}; for (const id of ids) { const v = (file.get(id) || []).shift(); if (v != null) d[id] = v; }
        if (avant[i] !== final[i] || (avecDurees && memesDurees(d, garderDurees(dureesDe(caseDe(m, w)), ids)) === false)) lignes.push(avecD({ semaine: w, ...contenu(final[i]) }, d));
      });
      await enregistrerCases(m, lignes);
      toast(final.some((x, i) => x !== apres[i]) ? message + ' (les séances bloquées 🔒 n’ont pas bougé)' : message);
    } catch (e) { erreur(e); }
    dessiner();
  }
  // séances bloquées 🔒 : elles gardent leurs semaines quoi qu'on fasse ; les autres séances s'écoulent autour d'elles, dans le même ordre
  function respecterVerrous(m, T, avant, apres) {
    const fixes = new Map();
    T.forEach((w, i) => { if (avant[i] && bloquee(m, w)) fixes.set(i, avant[i]); });
    if (!fixes.size) return apres;
    // on retire de « apres » chaque semaine bloquée (l'occurrence de sa clé la plus proche de sa place d'origine)
    const pris = new Set();
    for (const [i, cle] of fixes) {
      let best = -1;
      apres.forEach((x, k) => { if (x === cle && !pris.has(k) && (best < 0 || Math.abs(k - i) < Math.abs(best - i))) best = k; });
      if (best >= 0) pris.add(best);
    }
    const flux = apres.filter((_, k) => !pris.has(k));
    const r = []; let j = 0;
    for (let i = 0; i < T.length; i++) r.push(fixes.has(i) ? fixes.get(i) : (flux[j++] ?? ''));
    if (flux.slice(j).some(Boolean)) throw new Error('Plus assez de semaines libres : les séances bloquées 🔒 empêchent ce décalage.');
    return r;
  }
  const bloquee = (m, w) => !!caseDe(m, w)?.bloquee;
  const erreurBloquee = () => new Error('Cette séance est bloquée 🔒 à sa date : débloquez-la d’abord (cliquez sa case).');
  // semaines occupées par la séance (ou le texte) de la semaine w : toutes celles de la séance, ou le bloc consécutif du texte
  function semainesDuBloc(m, w) {
    const T = semainesCours(), v = T.map((x) => cleDe(m, x)), i = T.indexOf(w), cle = v[i];
    if (i < 0 || !cle) return [w];
    if (cle.startsWith('s')) return T.filter((_, k) => v[k] === cle);
    let a = i, b = i; while (a > 0 && v[a - 1] === cle) a--; while (b < v.length - 1 && v[b + 1] === cle) b++;
    return T.slice(a, b + 1);
  }
  async function basculerBlocage(m, w, valeur) {
    try { await enregistrerCases(m, semainesDuBloc(m, w).map((x) => ({ semaine: x, bloquee: valeur }))); }
    catch (e) { throw /bloquee/.test(e.message) ? new Error('Exécutez d’abord le script SQL 35 dans Supabase pour pouvoir bloquer une séance.') : e; }
    toast(valeur ? 'Séance bloquée 🔒 à sa date' : 'Séance débloquée');
  }

  // déplacer la séance (toutes ses semaines consécutives) de la semaine « de » pour qu'elle commence à la semaine « vers »
  async function deplacer(m, de, vers) {
    const T = semainesCours(), v = T.map((w) => cleDe(m, w));
    const i = T.indexOf(de), p = T.indexOf(vers);
    if (i < 0 || p < 0 || !v[i]) return;
    if (bloquee(m, de)) return erreur(erreurBloquee());
    // semaine de suite glissée : elle seule se déplace, la séance de base reste en place
    if (estSuite(m, de)) {
      if (p === i) return;
      if (!v[p]) { const apres = v.slice(); apres[i] = ''; apres[p] = v[i]; await appliquer(m, T, v, apres, 'Semaine de suite déplacée'); return; }
      const sans = v.slice(); sans.splice(i, 1); sans.push('');
      const q = p > i ? p - 1 : p;
      const e = sans.findIndex((x, k) => k > q && !x);
      if (e < 0) return erreur(new Error('Plus aucune semaine libre après celle-ci dans cette matière.'));
      for (let k = e; k > q; k--) sans[k] = sans[k - 1];
      sans[q] = v[i];
      await appliquer(m, T, v, sans, 'Semaine de suite déplacée : les suivantes se sont décalées');
      return;
    }
    let i0 = i, i1 = i;
    while (i0 > 0 && v[i0 - 1] === v[i]) i0--;
    while (i1 < v.length - 1 && v[i1 + 1] === v[i]) i1++;
    if (p >= i0 && p <= i1) return;
    // cases d'arrivée libres (pour toute la durée de la séance) : la séance y va seule, les autres ne bougent pas
    const n = i1 - i0 + 1;
    if (p + n <= v.length && Array.from({ length: n }, (_, k) => p + k).every((k) => !v[k] || (k >= i0 && k <= i1))) {
      const apres = v.slice();
      for (let k = i0; k <= i1; k++) apres[k] = '';
      for (let k = 0; k < n; k++) apres[p + k] = v[i0];
      await appliquer(m, T, v, apres, 'Séance déplacée sur la case libre');
      return;
    }
    const bloc = v.slice(i0, i1 + 1), reste = v.slice(0, i0).concat(v.slice(i1 + 1));
    const q = Math.min(p, reste.length);
    const apres = reste.slice(0, q).concat(bloc, reste.slice(q));
    await appliquer(m, T, v, apres, 'Séance déplacée : les suivantes se sont décalées');
  }
  // placer une séance (ou un texte) à la semaine w ; si elle est occupée, les suivantes descendent jusqu'à la 1re semaine libre
  // la semaine w prolonge-t-elle la séance (ou le texte) de la semaine de cours précédente ?
  function estSuite(m, w) {
    const T = semainesCours(), i = T.indexOf(w);
    return i > 0 && !!cleDe(m, w) && cleDe(m, T[i - 1]) === cleDe(m, w);
  }
  // retirer une séance placée (toutes ses semaines : elle retourne dans « Séances à placer ») ou une seule semaine de suite ;
  // decaler : les séances suivantes remontent pour combler la place libérée
  async function retirer(m, w, { suite = false, decaler = false } = {}) {
    const T = semainesCours(), v = T.map((x) => cleDe(m, x)), i = T.indexOf(w), cle = v[i];
    if (i < 0 || !cle) return;
    if (bloquee(m, w)) return erreur(erreurBloquee());
    let idx;
    if (suite) idx = [i];
    else if (cle.startsWith('s')) idx = v.map((x, k) => (x === cle ? k : -1)).filter((k) => k >= 0);
    else { let a = i, b = i; while (a > 0 && v[a - 1] === cle) a--; while (b < v.length - 1 && v[b + 1] === cle) b++; idx = Array.from({ length: b - a + 1 }, (_, k) => a + k); }
    const enleve = new Set(idx);
    const apres = decaler ? v.filter((_, k) => !enleve.has(k)).concat(idx.map(() => '')) : v.map((x, k) => (enleve.has(k) ? '' : x));
    await appliquer(m, T, v, apres, suite ? 'Semaine de suite supprimée' : cle.startsWith('s') ? 'Séance retirée : elle est de nouveau « à placer »' : 'Texte retiré');
  }
  // demande de confirmation (avec le choix de faire remonter les suivantes)
  async function demanderRetrait(m, w) {
    if (bloquee(m, w)) { erreur(erreurBloquee()); return false; }
    const suite = estSuite(m, w), x = seanceDe(m, w), c = caseDe(m, w) || {};
    const remonter = h('input', { type: 'checkbox' });
    const quoi = suite ? `la semaine de suite (${libSemaine(w)}) de la séance ${x ? num(x) : '« ' + c.texte + ' »'}`
      : x ? `la séance ${num(x)}${x.titre ? ' « ' + x.titre + ' »' : ''} de la progression (toutes ses semaines)` : `le texte « ${c.texte} »`;
    const ok = await fenetre(suite ? 'Supprimer une semaine de suite' : 'Retirer de la progression', h('div', { class: 'formulaire etroit' },
      h('p', {}, `Retirer ${quoi} ?`),
      x && !suite ? h('p', { class: 'aide' }, 'La séance reste dans le séquençage et retourne dans « Séances à placer ».') : null,
      h('label', { class: 'interrupteur' }, remonter, 'Faire remonter les séances suivantes pour combler la place')),
    [{ texte: 'Annuler', valeur: false }, { texte: suite ? 'Supprimer la suite' : 'Retirer', classe: 'danger', valeur: true }]);
    if (ok) await retirer(m, w, { suite, decaler: remonter.checked });
    return !!ok;
  }

  // décaler d'une semaine de cours (sens = +1 : plus tard, -1 : plus tôt) la séance de la semaine w et toutes les suivantes
  // de la matière ; les semaines de vacances / stage / épreuves sont sautées, les notes restent sur leurs semaines
  function debutBloc(m, T, v, w) { let i = T.indexOf(w); while (i > 0 && v[i - 1] === v[i] && v[i]) i--; return i; }
  async function decaler(m, w, sens) {
    const T = semainesCours(), v = T.map((x) => cleDe(m, x));
    const i0 = estSuite(m, w) ? T.indexOf(w) : debutBloc(m, T, v, w);   // depuis une semaine de suite : la séance de base ne bouge pas
    if (i0 < 0 || !v[i0]) return;
    if (bloquee(m, T[i0])) throw erreurBloquee();
    let apres;
    if (sens > 0) {
      if (v[v.length - 1]) throw new Error('La dernière semaine de cours de la formation est occupée : impossible de tout décaler.');
      apres = v.slice(0, i0).concat('', v.slice(i0, -1));
    } else {
      if (i0 === 0 || v[i0 - 1]) throw new Error('La semaine de cours précédente n’est pas libre : impossible d’avancer.');
      apres = v.slice(0, i0 - 1).concat(v.slice(i0), '');
    }
    await appliquer(m, T, v, apres, sens > 0 ? 'Séance et suivantes décalées d’une semaine' : 'Séance et suivantes avancées d’une semaine');
  }
  async function inserer(m, w, cle, message = 'Séance placée') {
    const T = semainesCours(), v = T.map((x) => cleDe(m, x)), p = T.indexOf(w);
    if (p < 0) return erreur(new Error('Semaine de vacances / stage / épreuves : choisissez une semaine de cours.'));
    const apres = v.slice();
    if (apres[p]) {
      const e = apres.findIndex((x, k) => k > p && !x);
      if (e < 0) return erreur(new Error('Plus aucune semaine libre après celle-ci dans cette matière.'));
      for (let k = e; k > p; k--) apres[k] = apres[k - 1];
    }
    apres[p] = cle;
    await appliquer(m, T, v, apres, apres[p + 1] && v[p] ? message + ' : les suivantes se sont décalées' : message);
  }

  // ------------------------------------------------------------------------------------- dessin
  let glisse = null;
  const garde = { x: 0, y: 0, t: 0 };
  const estAujourdhui = (w) => { const t = new Date(); return t >= lundi(w) && t < jourDe(w, 7); };
  let premierDessin = true;   // à l'ouverture : la page se place sur la semaine en cours
  const allerAujourdhui = () => {
    if (!premierDessin) return; premierDessin = false;
    const c = zone.querySelector('tr.auj-ligne, .frise-sem.auj');
    if (c) requestAnimationFrame(() => c.scrollIntoView({ block: 'center', inline: 'center' }));
  };
  function dessiner() {
    const conteneur = zone.querySelector('.tableau-progression, .frise-defile');
    if (conteneur) { garde.x = conteneur.scrollLeft; garde.t = conteneur.scrollTop; garde.y = window.scrollY; }
    const mats = filtre === 'toutes' ? ctx.matieres : ctx.matieres.filter((m) => String(m.id) === filtre);
    const detail = mats.length === 1;
    const w0 = annee * SEM_AN, w1 = w0 + SEM_AN;

    const entete = h('header', { class: 'entete-page' },
      h('div', {}, h('h1', {}, eleve ? '🗓  Calendrier de ma formation' : 'Progression'),
        h('p', { class: 'sous-titre' }, `Promotion ${P.libelle}  ·  ${annee === 0 ? '1re' : '2e'} année ${Y + annee}-${Y + annee + 1}`)),
      h('div', { class: 'actions-page' },
        eleve ? null : h('div', { class: 'bascule' }, [['tableau', '☷  Tableau'], ['frise', '▬  Frise']].map(([v, t]) => h('button', { class: 'btn' + (v === vue ? ' principal' : ''),
          onclick: () => { vue = v; ecrire(CLE_VUE, v); garde.x = 0; garde.t = 0; dessiner(); } }, t))),
        h('div', { class: 'bascule' }, [0, 1].map((a) => h('button', { class: 'btn' + (a === annee ? ' principal' : ''),
          onclick: () => { annee = a; ecrire(CLE_AN, String(a)); garde.t = 0; garde.x = 0; dessiner(); } }, a === 0 ? '1re année' : '2e année'))),
        eleve ? null : boutonAnnuler(ctx, 'progression'),
        !eleve && detail && ctx.enseigne(mats[0].id) ? h('button', { class: 'btn danger-texte', title: `Vider toute la progression de ${mats[0].nom} (cette promotion) pour repartir de zéro`, onclick: () => viergeMatiere(mats[0]) }, '⟲  Progression vierge') : null,
        eleve ? null : h('button', { class: 'btn', onclick: () => imprimer('A3 landscape') }, '🖶  Imprimer'),
        eleve ? null : h('button', { class: 'btn', onclick: () => telechargerPDF(mats) }, '⬇  PDF A3'),
        h('select', { class: 'champ choix-mat', onchange: (e) => { filtre = e.target.value; ecrire(CLE_MAT, filtre); dessiner(); } },
          h('option', { value: 'toutes', selected: filtre === 'toutes' }, 'Toutes les matières'),
          ctx.matieres.map((m) => h('option', { value: m.id, selected: String(m.id) === filtre }, m.nom)))));

    const legende = h('div', { class: 'legende' },
      VACANCES.map((v) => h('span', { class: 'leg vac-' + cls(v) }, v)),
      h('span', { class: 'leg app-presents' }, 'Apprentis présents'), h('span', { class: 'leg app-pfmp' }, 'Apprentis en PFMP'),
      EVENEMENTS.map((e) => h('span', { class: 'leg ev-' + cls(e) }, e)),
      h('span', { class: 'aide' }, eleve ? 'Cliquez une séance pour ouvrir son détail : objectifs, compétences, savoirs, cours, travail à la maison. Passez la souris sur un jour coloré (ou appuyez dessus) pour voir son évènement.' : detail ? 'Glisser une séance pour la déplacer (les suivantes se décalent) ; glisser une séance « à placer » dans une semaine ; cliquer une case pour la modifier.'
        : 'Glisser une séance pour la déplacer ; cliquer une case pour choisir la séance. Choisir une seule matière pour voir le détail et les séances à placer.'));

    const tete = h('tr', {}, h('th', { class: 'col-sem' }, 'Semaine'), h('th', { class: 'col-jours' }, 'Évènements du jour'),
      h('th', { class: 'col-app' }, 'Apprentis'), h('th', { class: 'col-vac' }, 'Vacances / autres'),
      mats.map((m) => {
        const toutes = seancesDe(m), placees = placeesDe(m);
        return h('th', { class: 'col-mat', style: { '--couleur': m.couleur } }, h('div', { class: 'nom-mat' }, m.nom),
          eleve ? null : h('div', { class: 'compte' }, `${toutes.filter((x) => placees.has(x.id)).length} / ${toutes.length} séances placées`),
          eleve || !avecDurees || !('duree_creneau' in m) ? null : h('button', { class: 'creneau-defaut', type: 'button', disabled: !ctx.peutMatiere(m.id),
            title: ctx.peutMatiere(m.id) ? 'Durée du créneau par défaut de la matière (modifiable ensuite semaine par semaine)' : 'Durée du créneau par défaut (réglée par les enseignants de la matière)',
            onclick: () => reglerCreneau(m) }, '⏱ ' + (m.duree_creneau ? heures(m.duree_creneau) + ' / sem.' : 'créneau ?') + (m.jour_cours ? ' · ' + JOURS_COURS[m.jour_cours - 1] : '')));
      }));

    const corps = [];
    let moisPrec = -1;
    const prec = new Map(mats.map((m) => [m.id, '']));
    for (let w = 0; w < w1; w++) {
      // séquence / séance de la semaine de cours précédente (pour les bandeaux de séquence et les « suite »)
      if (w < w0) { if (enCours(w)) mats.forEach((m) => prec.set(m.id, cleDe(m, w))); continue; }
      const mer = jourDe(w, 2);
      if (mer.getMonth() !== moisPrec) {
        moisPrec = mer.getMonth();
        corps.push(h('tr', { class: 'ligne-mois' }, h('td', { colspan: 4 + mats.length }, MOIS[moisPrec] + ' ' + mer.getFullYear())));
      }
      const sem = semaines.get(w) || {};
      const vac = sem.vacances || '';
      const tr = h('tr', { class: 'semaine' + (vac ? ' vac-' + cls(vac) : '') + (estAujourdhui(w) ? ' auj-ligne' : ''), title: estAujourdhui(w) ? 'Semaine en cours' : null },
        h('td', { class: 'col-sem' }, h('b', {}, 'S' + semaineIso(lundi(w))), h('span', {}, `${jj(lundi(w))} → ${jj(jourDe(w, 4))}`)),
        h('td', { class: 'col-jours' }, h('div', { class: 'jours' }, JOURS.map((l, k) => {
          const j = w * 7 + k, ev = jours.get(j) || '';
          if (eleve) {   // lecture seule : l'évènement apparaît dans une bulle au survol (ou à l'appui sur téléphone)
            const b = h('button', { class: 'jour lecture' + (k >= 5 ? ' we' : '') + (ev ? ' ev-' + cls(ev) + ' avec-ev' : ''), type: 'button', 'aria-label': ev ? `${jourLong(w, k)} : ${ev}` : jourLong(w, k) },
              h('i', {}, l), h('span', {}, jourDe(w, k).getDate()));
            if (ev) bulleJour(b, jourLong(w, k), ev);
            return b;
          }
          return h('button', { class: 'jour' + (k >= 5 ? ' we' : '') + (ev ? ' ev-' + cls(ev) : ''), type: 'button', title: ev ? `${jj(jourDe(w, k))} : ${ev}` : jj(jourDe(w, k)),
            onclick: () => choisirEvenement(w, k) }, h('i', {}, l), h('span', {}, jourDe(w, k).getDate()));
        }))),
        h('td', { class: 'col-app' }, selection(sem.apprentis || '', APPRENTIS, (v) => majSemaine(w, 'apprentis', v), 'app')),
        h('td', { class: 'col-vac' }, selection(vac, VACANCES, async (v) => { await majSemaine(w, 'vacances', v); dessiner(); }, 'vac')),
        mats.map((m) => cellule(m, w, prec, detail, vac)));
      if (enCours(w)) mats.forEach((m) => prec.set(m.id, cleDe(m, w)));
      corps.push(tr);
    }
    const tableau = h('div', { class: 'tableau-progression' }, h('table', { class: 'progression' + (detail ? ' detail' : '') },
      h('thead', {}, tete), h('tbody', {}, corps)));
    if (vue === 'frise') {
      const f = frise(mats, w0);
      vider(zone, entete, legendeFrise(detail), detail && !eleve ? aPlacer(mats[0]) : null, f);
      f.scrollLeft = garde.x; f.scrollTop = garde.t;
      window.scrollTo(0, garde.y);
      allerAujourdhui();
      return;
    }
    vider(zone, entete, legende, detail && !eleve ? aPlacer(mats[0]) : null, tableau);
    tableau.scrollLeft = garde.x; tableau.scrollTop = garde.t;
    window.scrollTo(0, garde.y);
    allerAujourdhui();
  }

  // ------------------------------------------------------------------------------------- PDF A3 paysage
  async function telechargerPDF(mats) {
    const coche = (t, v) => { const el = h('input', { type: 'checkbox', checked: v }); return { el, l: h('label', { class: 'interrupteur' }, el, t) }; };
    const vF = coche('Frise (une page par année)', vue === 'frise'), vT = coche('Tableau (deux pages par année)', vue === 'tableau');
    const a1 = coche(`1re année (${Y}-${Y + 1})`, annee === 0), a2 = coche(`2e année (${Y + 1}-${Y + 2})`, annee === 1);
    const ok = await fenetre('Télécharger la progression en PDF', h('div', { class: 'formulaire choix-pdf' },
      h('p', { class: 'aide' }, `A3 paysage · ${mats.length === ctx.matieres.length ? 'toutes les matières' : mats.map((m) => m.nom).join(', ')} (le choix des matières suit le menu de la page).`),
      h('b', {}, 'Vues'), vF.l, vT.l, h('b', {}, 'Années'), a1.l, a2.l),
    [{ texte: 'Annuler', valeur: false }, { texte: '⬇  Télécharger', classe: 'principal', action: () => {
      if (!vF.el.checked && !vT.el.checked) throw new Error('Cochez au moins une vue.');
      if (!a1.el.checked && !a2.el.checked) throw new Error('Cochez au moins une année.');
      return true;
    } }]);
    if (!ok) return;
    try {
      toast('Préparation du PDF…');
      const [{ chargerOutils }, { creerPDFProgression }, { telecharger, nomFichier }] = await Promise.all([import('../pdf.js'), import('../pdfProgression.js'), import('../echange.js')]);
      await chargerOutils();
      const logo = await fetch('img/logo.jpg').then((r) => r.arrayBuffer()).catch(() => null);
      const octets = await creerPDFProgression({
        promo: P.libelle, Y, annees: [a1.el.checked ? 0 : null, a2.el.checked ? 1 : null].filter((x) => x !== null),
        vues: [vF.el.checked ? 'frise' : null, vT.el.checked ? 'tableau' : null].filter(Boolean),
        mats: mats.map((m) => ({ ...m, code: ctx.codeMat(m) })),
        vacances: (w) => semaines.get(w)?.vacances || '', apprentis: (w) => semaines.get(w)?.apprentis || '',
        evenements: (w) => JOURS.map((_, k) => ({ k, ev: jours.get(w * 7 + k) || '' })).filter((x) => x.ev),
        cle: (m, w) => cleDe(m, w) || (elementsDe(caseDe(m, w)).length ? 'e' + w : ''), suite: (m, w) => estSuite(m, w),
        texte: (m, w) => [caseDe(m, w)?.texte, ...(seanceDe(m, w) ? [] : elementsDe(caseDe(m, w)).map(libElement))].filter(Boolean).join(' · '),
        seance: (m, w) => { const x = seanceDe(m, w), ys = autresDe(m, w); return x ? { num: [x, ...ys].map(num).join(' + '), titre: [...[x, ...ys].map((y) => y.titre || ''), ...elementsDe(caseDe(m, w)).map(libElement)].join(' · '), seq: x.seq } : null; },
        compte: (m) => { const t = seancesDe(m), pl = placeesDe(m); return [t.filter((x) => pl.has(x.id)).length, t.length]; },
      }, logo);
      telecharger(nomFichier(`Progression_${P.libelle}.pdf`), new Blob([octets], { type: 'application/pdf' }));
      toast('PDF téléchargé');
    } catch (e) { erreur(e); }
  }

  // ------------------------------------------------------------------------------------- bulle d'évènement (espace élève)
  function jourLong(w, k) { return jourDe(w, k).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); }
  function bulleJour(b, quand, ev) {
    const montrer = () => {
      let d = document.querySelector('.bulle-jour');
      if (!d) { d = h('div', { class: 'bulle-jour', role: 'tooltip' }); document.body.append(d); }
      vider(d, h('small', {}, quand), h('b', {}, ev));
      d.hidden = false;
      const r = b.getBoundingClientRect(), lw = d.offsetWidth, lh = d.offsetHeight;
      const x = Math.max(8, Math.min(window.innerWidth - lw - 8, r.left + r.width / 2 - lw / 2));
      const y = r.bottom + 6 + lh > window.innerHeight ? r.top - lh - 6 : r.bottom + 6;
      d.style.left = x + 'px'; d.style.top = y + 'px';
    };
    const cacher = () => { const d = document.querySelector('.bulle-jour'); if (d) d.hidden = true; };
    b.addEventListener('mouseenter', montrer); b.addEventListener('focus', montrer);
    b.addEventListener('mouseleave', cacher); b.addEventListener('blur', cacher);
    b.addEventListener('click', montrer);
  }
  if (eleve) { const c = () => { const d = document.querySelector('.bulle-jour'); if (d) d.hidden = true; }; window.addEventListener('scroll', c, { passive: true }); window.addEventListener('hashchange', c, { once: true }); }

  // ------------------------------------------------------------------------------------- vue « frise »
  // le temps de gauche à droite (une colonne par semaine), une bande par matière ; séances en blocs colorés
  function legendeFrise(detail) {
    return h('div', { class: 'legende' },
      VACANCES.map((v) => h('span', { class: 'leg vac-' + cls(v) }, v)),
      h('span', { class: 'leg app-presents' }, 'Apprentis présents'), h('span', { class: 'leg app-pfmp' }, 'Apprentis en PFMP'),
      EVENEMENTS.map((e) => h('span', { class: 'leg ev-' + cls(e) }, e)),
      h('span', { class: 'leg frise-auj' }, 'Aujourd’hui'),
      h('span', { class: 'aide' }, eleve ? 'Cliquez une séance pour ouvrir son détail.' : detail ? 'Glisser un bloc pour déplacer la séance (les suivantes se décalent) ; glisser une séance « à placer » sur la frise ; cliquer pour modifier.'
        : 'Glisser un bloc pour déplacer la séance ; cliquer un bloc ou une case vide pour la modifier. Cliquer les lignes du haut pour les vacances, les apprentis et les évènements.'));
  }

  function frise(mats, w0) {
    const N = SEM_AN, semaines0 = Array.from({ length: N }, (_, i) => w0 + i);
    const col = (w) => w - w0 + 2;
    const aujourdhui = (() => { const t = new Date(); return semaines0.find((w) => t >= lundi(w) && t < jourDe(w, 7)); })();
    const ligne = (classe, libelle, ...contenu) => h('div', { class: 'frise-ligne ' + classe, style: { gridTemplateColumns: `var(--frise-lib) repeat(${N}, var(--frise-sem))` } },
      h('div', { class: 'frise-lib' }, libelle), contenu);
    // regroupe des semaines consécutives de même valeur : [{ debut, fin, v }]
    const plages = (valeur) => {
      const r = [];
      for (const w of semaines0) {
        const v = valeur(w), d = r[r.length - 1];
        if (v && d && d.v === v && d.fin === w - 1) d.fin = w; else if (v) r.push({ debut: w, fin: w, v });
      }
      return r;
    };
    const mp = (w) => (jourDe(w, 2).getMonth() % 2 ? ' mp' : '');
    const fond = (w, extra = '') => h('div', { class: 'frise-case' + mp(w) + (semaines.get(w)?.vacances ? ' vac-' + cls(semaines.get(w).vacances) : '') + (w === aujourdhui ? ' auj' : '') + extra,
      style: { gridColumn: col(w), gridRow: '1 / -1' } });

    // mois et semaines
    const moisL = plages((w) => { const d = jourDe(w, 2); return `${MOIS[d.getMonth()]} ${d.getFullYear()}`; });
    const tete = [
      ligne('frise-mois', '', moisL.map((p) => h('div', { class: 'frise-mois-lib', style: { gridColumn: `${col(p.debut)} / ${col(p.fin) + 1}` } }, p.v))),
      ligne('frise-semaines', 'Semaine', semaines0.map((w) => h('div', { class: 'frise-sem' + mp(w) + (w === aujourdhui ? ' auj' : ''), style: { gridColumn: col(w) },
        title: libSemaine(w) + (w === aujourdhui ? ' · semaine en cours' : '') }, h('b', {}, 'S' + semaineIso(lundi(w))), h('span', {}, jj(lundi(w)))))),
    ];
    // calendrier commun : vacances, apprentis, évènements
    const vacL = plages((w) => semaines.get(w)?.vacances || '');
    const appL = plages((w) => semaines.get(w)?.apprentis || '');
    const commun = [
      ligne('frise-commun', '🏖  Vacances / autres', semaines0.map((w) => h('div', { class: 'frise-case clic' + mp(w) + (w === aujourdhui ? ' auj' : ''), style: { gridColumn: col(w), gridRow: 1 },
        title: `${libSemaine(w)} : cliquer pour choisir`, onclick: () => choisirSemaine(w, 'vacances', VACANCES) })),
        vacL.map((p) => h('div', { class: 'frise-bande vac-' + cls(p.v), style: { gridColumn: `${col(p.debut)} / ${col(p.fin) + 1}`, gridRow: 1 } }, p.v))),
      ligne('frise-commun', '🏭  Apprentis', semaines0.map((w) => h('div', { class: 'frise-case clic' + mp(w) + (w === aujourdhui ? ' auj' : ''), style: { gridColumn: col(w), gridRow: 1 },
        title: `${libSemaine(w)} : apprentis ${semaines.get(w)?.apprentis || '—'} (cliquer pour choisir)`, onclick: () => choisirSemaine(w, 'apprentis', APPRENTIS) })),
        appL.map((p) => h('div', { class: 'frise-bande ' + (p.v === 'PFMP' ? 'app-pfmp' : p.v === 'Présents' ? 'app-presents' : ''), style: { gridColumn: `${col(p.debut)} / ${col(p.fin) + 1}`, gridRow: 1 } }, p.v))),
      ligne('frise-commun', '📌  Évènements', semaines0.map((w) => {
        const evs = JOURS.map((_, k) => ({ k, ev: jours.get(w * 7 + k) || '' })).filter((x) => x.ev);
        return h('div', { class: 'frise-case clic frise-ev' + mp(w) + (w === aujourdhui ? ' auj' : ''), style: { gridColumn: col(w), gridRow: 1 },
          title: evs.length ? evs.map((x) => `${jourDe(w, x.k).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} : ${x.ev}`).join('\n') : `${libSemaine(w)} : cliquer pour ajouter un évènement`,
          onclick: () => choisirJour(w) }, evs.map((x) => h('i', { class: 'ev-' + cls(EVENEMENTS.includes(x.ev) ? x.ev : 'autre') }, '▲')));
      })),
    ];
    // une bande par matière : séquences (fine bande) et séances (blocs)
    const bandes = mats.map((m) => {
      const modif = ctx.enseigne(m.id);
      const toutes = seancesDe(m), placees = placeesDe(m);
      // séquence de chaque semaine (les semaines de vacances au milieu d'une séquence la prolongent)
      const seqDe = semaines0.map((w) => { const x = seanceDe(m, w); return x ? x.seq : null; });
      semaines0.forEach((w, i) => {
        if (seqDe[i] || !semaines.get(w)?.vacances) return;
        const av = seqDe.slice(0, i).reverse().find((x, k, a) => x || !semaines.get(w - k - 1)?.vacances);
        const ap = seqDe.slice(i + 1).find((x, k) => x || !semaines.get(w + k + 1)?.vacances);
        if (av && ap && av.id === ap.id) seqDe[i] = av;
      });
      const seqL = plages((w) => seqDe[w - w0]?.id || '');
      const blocs = plages((w) => cleDe(m, w));
      const nP = toutes.filter((x) => placees.has(x.id)).length;
      const lib = h('div', { class: 'frise-lib frise-mat', style: { '--couleur': m.couleur } }, h('b', {}, m.nom),
        h('span', {}, `${nP} / ${toutes.length} séances placées`),
        h('div', { class: 'frise-jauge' }, h('i', { style: { width: (toutes.length ? Math.round((nP / toutes.length) * 100) : 0) + '%' } })));
      const ligneMat = h('div', { class: 'frise-ligne frise-matiere', style: { gridTemplateColumns: `var(--frise-lib) repeat(${N}, var(--frise-sem))`, '--couleur': m.couleur } },
        lib,
        semaines0.map((w) => {
          const c = fond(w, ' cible-mat');
          c.title = `${m.nom} · ${libSemaine(w)}${modif ? ' : cliquer pour placer une séance' : ''}`;
          c.addEventListener('click', () => ouvrirCase(m, w));
          if (modif && !semaines.get(w)?.vacances) {
            c.addEventListener('dragover', (e) => { if (glisse && glisse.m.id === m.id) { e.preventDefault(); c.classList.add('cible'); } });
            c.addEventListener('dragleave', () => c.classList.remove('cible'));
            c.addEventListener('drop', async (e) => {
              e.preventDefault(); c.classList.remove('cible');
              const g = glisse; glisse = null;
              if (!g || g.m.id !== m.id) return;
              if (g.element) await deplacerElement(m, g.w, w, g.element);
              else if (g.seule) await ajouterA(m, w, g);
              else if (g.nouvelle) { await inserer(m, w, 's' + g.nouvelle); await completerDuree(m, w, g.nouvelle); }
              else if (g.w !== w) await deplacer(m, g.w, w);
            });
          }
          return c;
        }),
        seqL.map((p) => { const sq = seqDe[p.debut - w0];
          return h('div', { class: 'frise-seq' + (sq.numero % 2 ? '' : ' seq-paire'), style: { gridColumn: `${col(p.debut)} / ${col(p.fin) + 1}`, gridRow: 1 }, title: `Séquence ${sq.numero}${sq.intitule ? ' · ' + sq.intitule : ''}` },
            h('b', {}, `S${sq.numero}`), sq.intitule || `Séquence ${sq.numero}`); }),
        blocs.map((p) => {
          const c = caseDe(m, p.debut), x = seanceDe(m, p.debut);
          const suite = x && blocs.some((q) => q !== p && q.v === p.v && q.fin < p.debut);
          const pb = x && !suite ? problemes(x) : [];
          const nbc = x ? (commentaires.get(x.id) || []).length : 0;
          const n = p.fin - p.debut + 1;
          const verrou = !eleve && bloquee(m, p.debut);
          const b = h('div', { class: 'frise-bloc' + (x ? (x.seq.numero % 2 ? '' : ' seq-paire') : ' libre') + (suite ? ' suite' : '') + (n === 1 ? ' court' : '') + (verrou ? ' bloquee' : ''), style: { gridColumn: `${col(p.debut)} / ${col(p.fin) + 1}`, gridRow: 2 },
            draggable: modif && !verrou ? 'true' : null,
            title: x ? `${num(x)} · ${x.titre || 'Séance sans titre'}\nSéquence ${x.seq.numero}${x.seq.intitule ? ' · ' + x.seq.intitule : ''}\n${libSemaine(p.debut)}${n > 1 ? ` → ${libSemaine(p.fin)} (${n} semaines)` : ''}`
              + (x.objectif_inter ? `\nObjectif : ${x.objectif_inter}` : '') + (c?.note ? `\nNote : ${c.note}` : '')
              + (pb.length ? '\n⚠ Prérequis pas encore faits : ' + pb.map((q) => etiq(q.y)).join(', ') : '')
              : `${c?.texte || ''}${c?.note ? '\nNote : ' + c.note : ''}` },
            h('b', {}, verrou ? '🔒 ' : '', x ? [x, ...autresDe(m, p.debut)].map(num).join(' + ') : '✎'), h('span', {}, x ? (suite ? '(suite)' : [x, ...autresDe(m, p.debut)].map((y) => y.titre || '').join(' · ')) : c?.texte || ''),
            pb.length ? h('i', { class: 'frise-alerte', title: 'Antériorité non respectée' }, '⚠') : null,
            nbc ? h('i', { class: 'frise-com' }, '💬' + nbc) : null,
            c?.note ? h('i', { class: 'frise-note', title: c.note }, '✎') : null);
          // bloc de plusieurs semaines : la semaine visée (sous la souris) est retenue ; une semaine de suite se glisse ou se décale seule
          let sous = p.debut;
          const viser = (e) => { const r = b.getBoundingClientRect(); sous = p.debut + Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n))); };
          if (n > 1) {
            b.style.backgroundImage = `repeating-linear-gradient(to right, transparent 0 calc(100% / ${n} - 1px), rgba(255,255,255,.65) calc(100% / ${n} - 1px) calc(100% / ${n}))`;
            b.title += '\n(glisser ou cliquer une semaine de suite pour la déplacer ou la décaler seule)';
          }
          b.addEventListener('pointerdown', viser);
          b.addEventListener('click', (e) => { if (b.classList.contains('glisse')) return; e.stopPropagation(); viser(e); ouvrirCase(m, sous); });
          if (modif && !verrou) {
            glisserDepuis(b, m, () => sous);
            const actions = h('span', { class: 'actions-bloc' });
            if (n > 1) actions.append(h('button', { class: 'retirer-puce', type: 'button', title: 'Raccourcir : supprimer la dernière semaine (suite)',
              onclick: (e) => { e.stopPropagation(); demanderRetrait(m, p.fin); } }, '－'));
            actions.append(boutonRetrait(m, p.debut, estSuite(m, p.debut)));
            b.append(actions);
          }
          return b;
        }));
      return ligneMat;
    });
    return h('div', { class: 'frise-defile' }, h('div', { class: 'frise' + (mats.length === 1 ? ' large' : ''), style: { '--frise-sem': mats.length === 1 ? '96px' : '52px', '--frise-lib': '170px' } }, tete, commun, bandes));
  }

  // vacances / apprentis d'une semaine (vue frise)
  async function choisirSemaine(w, champ, options) {
    if (!calendrierModifiable) return;
    const actuel = semaines.get(w)?.[champ] || '';
    const r = await fenetre(`${champ === 'vacances' ? 'Vacances / autres' : 'Apprentis'} · ${libSemaine(w)}`, h('p', { class: 'aide' }, 'Choisir pour cette semaine :'),
      [{ texte: '—  (rien)', classe: actuel ? '' : 'principal', valeur: '\u0000' }, ...options.map((o) => ({ texte: o, classe: o === actuel ? 'principal' : '', valeur: o }))]);
    if (r === null || r === undefined || r === false) return;
    try { await majSemaine(w, champ, r === '\u0000' ? '' : r); toast('Enregistré'); dessiner(); } catch (e) { erreur(e); }
  }
  // évènement : choisir le jour de la semaine, puis l'évènement
  async function choisirJour(w) {
    if (!calendrierModifiable) return;
    const k = await fenetre(`Évènement · ${libSemaine(w)}`, h('p', { class: 'aide' }, 'Quel jour ?'),
      JOURS.map((_, i) => ({ texte: `${jourDe(w, i).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' })}${jours.get(w * 7 + i) ? ' ▲' : ''}`, valeur: String(i) })));
    if (k === null || k === undefined || k === false) return;
    await choisirEvenement(w, Number(k));
  }

  const cls = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]+/g, '-');

  function selection(valeur, options, enregistrer, type) {
    const s = h('select', { class: 'mini ' + type, disabled: !calendrierModifiable },
      h('option', { value: '' }, '—'), options.map((o) => h('option', { value: o, selected: o === valeur }, o)),
      valeur && !options.includes(valeur) ? h('option', { value: valeur, selected: true }, valeur) : null);
    s.dataset.v = valeur || '';
    s.addEventListener('change', async () => { try { await enregistrer(s.value); s.dataset.v = s.value; toast('Enregistré'); } catch (e) { erreur(e); } });
    return s;
  }

  function cellule(m, w, prec, detail, vac) {
    const modif = ctx.enseigne(m.id);
    const c = caseDe(m, w), se = seanceDe(m, w), cle = cleDe(m, w);
    const td = h('td', { class: 'col-mat' + (vac ? ' hors-cours' : ''), style: { '--couleur': m.couleur } });
    const verrou = !eleve && bloquee(m, w);
    const bouge = modif && !vac && !verrou;   // une séance bloquée ne se glisse pas et ne se retire pas
    if (se) {
      const suite = enCours(w) && prec.get(m.id) === cle;
      const precSe = prec.get(m.id)?.startsWith('s') ? seances.get(parseInt(prec.get(m.id).slice(1), 10)) : null;
      if (!suite && (!precSe || precSe.seq.id !== se.seq.id)) td.append(h('div', { class: 'bande-seq' }, libSeq(se.seq)));
      const puce = h('div', { class: 'puce' + (suite ? ' suite' : '') + (verrou ? ' bloquee' : ''), draggable: bouge ? 'true' : null,
        title: se.objectifs_ops ? 'Objectifs opérationnels :\n' + se.objectifs_ops : (se.objectif_inter || '') },
        verrou ? h('span', { class: 'cadenas', title: 'Séance bloquée à cette date : elle ne bouge pas quand on déplace ou décale les autres' }, '🔒') : null,
        h('b', {}, num(se)), ' ', suite ? h('span', { class: 'gris' }, '(suite)') : h('span', {}, se.titre || 'Séance sans titre'), etiquetteDuree(c, se));
      if (detail && !suite) {
        if (se.objectif_inter) puce.append(h('div', { class: 'obj' }, se.objectif_inter));
        const codes = [...(se.competences || []), ...(se.savoirs || [])];
        if (codes.length) puce.append(h('div', { class: 'codes-prog' }, codes.map((x) => h('span', { title: ref.comp[x]?.libelle || ref.sav[x]?.libelle || '' }, x))));
      }
      if (bouge) glisserDepuis(puce, m, w);
      const pb = suite ? [] : problemes(se);
      if (pb.length) puce.append(h('span', { class: 'alerte-pre', title: 'Prérequis pas encore faits à cette date :\n' + pb.map((p) =>
        `${etiq(p.y)} ${p.y.titre || ''} — ${p.dy === null ? 'pas placée' : 'placée ' + libSemaine(p.dy)}`).join('\n') }, '⚠ antériorité'));
      if (faites?.has(se.id) && !suite) puce.append(h('span', { class: 'marque-faite', title: 'Séance faite le ' + dateFr(faites.get(se.id).fait_le) }, '✔'));
      const nbc = (commentaires.get(se.id) || []).length;
      if (nbc && !suite) puce.append(h('span', { class: 'bulle-com', title: `${nbc} commentaire(s) : cliquer pour les lire` }, '💬 ' + nbc));
      if (bouge) puce.append(idsCase(c).length > 1 ? h('button', { class: 'retirer-puce', type: 'button', title: 'Retirer cette séance de la semaine (les autres restent)',
        onclick: async (e) => { e.stopPropagation(); await retirerUne(m, w, se.id); } }, '✖') : boutonRetrait(m, w, suite));
      td.append(puce);
      // 2e à 4e séances : « (suite) » si la séance était déjà placée la semaine de cours précédente
      const T0 = semainesCours(), wPrec = T0[T0.indexOf(w) - 1];
      const avant = wPrec === undefined ? [] : idsCase(caseDe(m, wPrec));
      autresDe(m, w).forEach((se2, k) => {
        const s2 = avant.includes(se2.id);
        const p2 = h('div', { class: 'puce deuxieme' + (s2 ? ' suite' : ''), draggable: bouge ? 'true' : null, title: (se2.objectif_inter || '') + `\n(${k + 2}e séance de la semaine : elle suit la 1re si on déplace la case ; glissez-la seule vers une autre semaine pour l’y ajouter)` },
          h('b', {}, num(se2)), ' ', s2 ? h('span', { class: 'gris' }, '(suite)') : h('span', {}, se2.titre || 'Séance sans titre'), etiquetteDuree(c, se2));
        if (detail && !s2 && se2.objectif_inter) p2.append(h('div', { class: 'obj' }, se2.objectif_inter));
        if (eleve) p2.addEventListener('click', (e) => { e.stopPropagation(); eleve.ouvrir(se2.id); });
        if (bouge) glisserDepuis(p2, m, w, null, se2.id);
        if (bouge) p2.append(h('button', { class: 'retirer-puce', type: 'button', title: 'Retirer cette séance de la semaine',
          onclick: async (e) => { e.stopPropagation(); await retirerUne(m, w, se2.id); } }, '✖'));
        td.append(p2);
      });
    } else if (c?.texte) {
      const puce = h('div', { class: 'puce libre' + (verrou ? ' bloquee' : ''), draggable: bouge ? 'true' : null }, verrou ? h('span', { class: 'cadenas', title: 'Bloqué à cette date' }, '🔒') : null, c.texte);
      if (bouge) { glisserDepuis(puce, m, w); puce.append(boutonRetrait(m, w, estSuite(m, w))); }
      td.append(puce);
    } else if (c?.seance_id) {
      td.append(h('div', { class: 'puce libre' }, 'Séance supprimée du séquençage'));
    }
    // autres éléments de la semaine (évaluation, CCF, examen blanc, texte libre) : ils restent sur leur semaine quand les séances se décalent
    for (const el of elementsDe(c)) {
      const [ico] = TYPES_EL[el.type] || ['•'];
      const pe = h('div', { class: 'puce element el-' + (el.type || 'texte'), draggable: modif && !vac ? 'true' : null,
        title: `${libElement(el)}${el.duree ? ' · ' + heures(Number(el.duree)) : ''}${el.description ? '\n' + el.description : ''}${modif ? '\n(glissez pour le déplacer vers une autre semaine)' : ''}` },
        h('span', { class: 'ico-el' }, ico), ' ', h('b', {}, el.nom || TYPES_EL[el.type]?.[1] || ''), el.duree ? h('small', { class: 'duree-puce' }, ' · ' + heures(Number(el.duree))) : null,
        detail && el.description ? h('div', { class: 'obj' }, el.description) : null);
      if (eleve) pe.addEventListener('click', (e) => { e.stopPropagation(); voirElement(el); });
      if (modif && !vac) {
        glisserDepuis(pe, m, w, null, null, el.id);
        pe.append(h('button', { class: 'retirer-puce', type: 'button', title: 'Retirer de la semaine', onclick: async (e) => { e.stopPropagation(); await majElements(m, w, elementsDe(c).filter((x) => x.id !== el.id), 'Élément retiré'); } }, '✖'));
      }
      td.append(pe);
    }
    // pendant un glisser : zone « ＋ Ajouter à cette semaine » sur une case qui a déjà des séances (sans rien décaler)
    if (se && modif && !vac && idsCase(c).length < maxSeances) {
      const z = h('div', { class: 'depot-ajout', title: 'Déposez ici pour ajouter la séance à cette semaine, à côté de celles qui y sont déjà' }, '＋ Ajouter à cette semaine');
      z.addEventListener('dragover', (e) => { if (glisse && glisse.m.id === m.id) { e.preventDefault(); e.stopPropagation(); z.classList.add('cible'); td.classList.remove('cible'); } });
      z.addEventListener('dragleave', () => z.classList.remove('cible'));
      z.addEventListener('drop', async (e) => { e.preventDefault(); e.stopPropagation(); z.classList.remove('cible'); const g = glisse; glisse = null; if (g && g.m.id === m.id) await (g.element ? deplacerElement(m, g.w, w, g.element) : ajouterA(m, w, g)); });
      z.addEventListener('click', (e) => e.stopPropagation());
      td.append(z);
    }
    const cr = creneauDe(m, c);
    if (!vac && cr && (c?.duree_creneau || idsCase(c).length)) td.prepend(h('div', { class: 'duree-creneau' + (c?.duree_creneau ? ' change' : '') + (sommeSemaine(c) > cr ? ' trop' : ''),
      title: (c?.duree_creneau ? 'Durée du créneau changée pour cette semaine' : 'Durée du créneau par défaut de la matière') + (sommeSemaine(c) ? ` · séances : ${heures(sommeSemaine(c))}` : '') },
      '⏱ ' + heures(cr) + (sommeSemaine(c) ? ` · ${heures(sommeSemaine(c))} placées` : '')));
    if (c?.note) td.append(h('div', { class: 'note-sem' }, c.note));
    if (modif && !vac && !cle && !c?.note) td.append(h('span', { class: 'ajout' }, '＋'));
    td.addEventListener('click', () => ouvrirCase(m, w));
    if (modif && !vac) {
      td.addEventListener('dragover', (e) => { if (glisse && glisse.m.id === m.id) { e.preventDefault(); td.classList.add('cible'); } });
      td.addEventListener('dragleave', () => td.classList.remove('cible'));
      td.addEventListener('drop', async (e) => {
        e.preventDefault(); td.classList.remove('cible');
        const g = glisse; glisse = null;
        if (!g || g.m.id !== m.id) return;
        if (g.element) await deplacerElement(m, g.w, w, g.element);
        else if (g.seule) await ajouterA(m, w, g);
        else if (g.nouvelle) { await inserer(m, w, 's' + g.nouvelle); await completerDuree(m, w, g.nouvelle); }
        else if (g.w !== w) await deplacer(m, g.w, w);
      });
    }
    return td;
  }

  function boutonRetrait(m, w, suite) {
    return h('button', { class: 'retirer-puce', type: 'button', title: suite ? 'Supprimer cette semaine de suite' : 'Retirer de la progression (retour dans « Séances à placer »)',
      onclick: (e) => { e.stopPropagation(); demanderRetrait(m, w); } }, '✖');
  }

  // ajoute la séance glissée (ou les séances de la case glissée) aux séances de la semaine w, sans rien décaler
  async function ajouterA(m, w, g) {
    const depuis = g.w !== null && g.w !== undefined && g.w !== w ? caseDe(m, g.w) : null;
    const ids = g.nouvelle ? [g.nouvelle] : g.seule ? [g.seule] : idsCase(depuis);
    const ici = idsCase(caseDe(m, w)), tout = [...new Set([...ici, ...ids])];
    if (!ids.length || tout.length === ici.length) return;
    if (tout.length > maxSeances) { toast(`${maxSeances} séances au plus la même semaine${maxSeances < 4 ? ' (exécutez le script 53 pour aller jusqu’à 4)' : ''}`, 'erreur'); return; }
    try {
      const dI = { ...dureesDe(caseDe(m, w)), ...garderDurees(dureesDe(depuis), ids) };
      const lignes = [avecD({ semaine: w, ...versCols(tout), texte: '' }, garderDurees(dI, tout))];
      if (depuis) { const reste = idsCase(depuis).filter((id) => !ids.includes(id)); lignes.push(avecD({ semaine: g.w, ...versCols(reste), texte: reste.length ? depuis.texte || '' : '' }, garderDurees(dureesDe(depuis), reste))); }   // mêmes colonnes sur chaque ligne (envoi groupé)
      await enregistrerCases(m, lignes);
      toast(ids.length > 1 ? 'Séances ajoutées à cette semaine' : 'Séance ajoutée à cette semaine'); dessiner();
      for (const id of ids.filter((x) => !ici.includes(x))) await completerDuree(m, w, id);
    } catch (e) { erreur(e); }
  }
  // durée d'une séance dans une semaine (« · 2 h »), et total des séances de la semaine
  // durée du créneau d'une semaine : celle de la semaine, sinon celle de la matière (script 55)
  const creneauDe = (m, c) => Number(c?.duree_creneau) || Number(m.duree_creneau) || null;
  async function reglerCreneau(m) {
    const sel = h('select', { class: 'champ' }, h('option', { value: '' }, '— non précisée —'), HEURES.map((v) => h('option', { value: v, selected: Number(m.duree_creneau) === v }, heures(v))));
    // jour du cours (script 66) : date automatique du travail préparatoire dans les fiches de déroulement
    const avecJour = 'jour_cours' in m;
    const jour = h('select', { class: 'champ' }, h('option', { value: '' }, '— non précisé —'), JOURS_COURS.map((j, i) => h('option', { value: i + 1, selected: Number(m.jour_cours) === i + 1 }, j)));
    const ok = await fenetre(`${m.nom} · créneau`, h('div', { class: 'formulaire' },
      h('p', { class: 'aide large' }, 'Durée par défaut du créneau de la matière, chaque semaine. Elle se change au besoin pour une semaine (cliquez la case).'),
      h('label', { class: 'large' }, 'Durée par défaut', sel),
      avecJour ? h('label', { class: 'large' }, 'Jour du cours', jour) : null,
      avecJour ? h('p', { class: 'aide large' }, 'Le travail préparatoire d’une séance est alors à faire pour ce jour-là, dans la semaine où la séance est placée (date modifiable dans la fiche de déroulement).') : null),
      [{ texte: 'Annuler', valeur: false }, { texte: 'Enregistrer', classe: 'principal', valeur: true }]);
    if (!ok) return;
    try {
      await db.rpc('regler_creneau', { m: m.id, h: sel.value ? Number(sel.value) : null }); m.duree_creneau = sel.value ? Number(sel.value) : null;
      if (avecJour && (Number(jour.value) || null) !== (Number(m.jour_cours) || null)) { await db.rpc('regler_jour_cours', { m: m.id, j: jour.value ? Number(jour.value) : null }); m.jour_cours = jour.value ? Number(jour.value) : null; }
      toast('Créneau enregistré'); dessiner();
    } catch (e) { erreur(e); }
  }
  const sommeSemaine = (c) => idsCase(c).reduce((t, id) => t + (Number(dureesDe(c)[id]) || 0), 0) + dureeElements(c);
  function etiquetteDuree(c, x) {
    const v = Number(dureesDe(c)[x.id]); if (!v) return null;
    return h('small', { class: 'duree-puce', title: `Durée cette semaine${x.duree ? ` (séance de ${heures(Number(x.duree))} au séquençage)` : ''}` }, ' · ' + heures(v));
  }
  // ------------------------------------------------------------------ durée d'une séance qu'on vient de placer à la semaine w
  // durée voulue : ce qui reste de sa durée au séquençage (ou celle qu'elle avait avant d'être déplacée). Si elle tient dans
  // le créneau, elle est notée ; sinon le site propose : étaler sur les semaines suivantes, agrandir le créneau, n'en placer
  // qu'une partie, la mettre entière dans une semaine suivante qui a la place, ou annuler.
  // durée d'une séance dans une semaine : celle notée, sinon (séance placée sur une seule semaine) sa durée au séquençage
  const dureeEff = (m, c, id) => { const v = Number(dureesDe(c)[id]); if (v) return v;
    const n = [...cases.values()].filter((k) => k.matiere_id === m.id && idsCase(k).includes(id)).length; return n === 1 ? Number(seances.get(id)?.duree) || 0 : 0; };
  const libreDe = (m, w, sauf) => { const c = caseDe(m, w), cr = creneauDe(m, c) || 8;
    return Math.max(0, cr - idsCase(c).filter((x) => x !== sauf).reduce((t, x) => t + dureeEff(m, c, x), 0) - dureeElements(c)); };
  const peutRecevoir = (m, w, id) => { const c = caseDe(m, w); return !(c?.texte && !idsCase(c).length) && !bloquee(m, w) && (idsCase(c).includes(id) || idsCase(c).length < maxSeances); };
  async function poserDuree(m, w, id, d) {
    const c = caseDe(m, w), ids = idsCase(c).includes(id) ? idsCase(c) : [...idsCase(c), id];
    const dd = { ...garderDurees(dureesDe(c), ids) }; if (d) dd[id] = d; else delete dd[id];
    return avecD({ semaine: w, ...versCols(ids), texte: '' }, dd);
  }
  async function completerDuree(m, w, id) {
    if (!avecDurees) return;
    const x = seances.get(id), c = caseDe(m, w); if (!x || !c || !idsCase(c).includes(id)) return;
    const deja = Number(dureesDe(c)[id]) || 0;
    const voulue = deja || Math.max(0, (Number(x.duree) || 0) - placeAilleurs(m, id, w));
    if (!voulue) return;
    const libre = libreDe(m, w, id), cr = creneauDe(m, c);
    if (voulue <= libre) { if (voulue !== deja) { await enregistrerCases(m, [await poserDuree(m, w, id, voulue)]); dessiner(); } return; }
    // ça ne tient pas : propositions
    const T = semainesCours(), apres = T.slice(T.indexOf(w) + 1);
    const etalement = []; let reste = voulue - libre;
    for (const s2 of apres) { if (reste <= 0) break; if (!peutRecevoir(m, s2, id)) continue; const l = Math.min(libreDe(m, s2, id), reste); if (l > 0) { etalement.push([s2, l]); reste -= l; } }
    const entiere = apres.find((s2) => peutRecevoir(m, s2, id) && libreDe(m, s2, id) >= voulue);
    const occupe = (cr || 8) - libre, agrandir = occupe + voulue <= 8 ? Math.ceil(occupe + voulue) : null;
    const lib = (s2) => `S${semaineIso(lundi(s2))}`;
    const choix = await fenetre(`${num(x)} · ${heures(voulue)} à placer`, h('div', { class: 'formulaire' },
      h('p', { class: 'large' }, `La séance ${num(x)}${x.titre ? ' « ' + x.titre + ' »' : ''} dure ${heures(voulue)}${deja ? '' : ' (séquençage)'}, mais il ne reste que ${heures(libre)} dans le créneau de ${heures(cr || 8)} de la ${lib(w)}${occupe ? ` (${heures(occupe)} déjà occupées)` : ''}.`),
      h('p', { class: 'aide large' }, 'Que faut-il faire ?')),
    [{ texte: 'Annuler le placement', valeur: 'annuler' },
      entiere !== undefined ? { texte: `La placer entière en ${lib(entiere)}`, valeur: 'entiere' } : null,
      libre > 0 ? { texte: `N’en placer que ${heures(libre)} ici (le reste à placer plus tard)`, valeur: 'partie' } : null,
      agrandir ? { texte: `Agrandir le créneau de la ${lib(w)} à ${heures(agrandir)}`, valeur: 'agrandir' } : null,
      etalement.length && reste <= 0 ? { texte: `Étaler : ${libre ? heures(libre) + ' ici, puis ' : ''}${etalement.map(([s2, l]) => `${heures(l)} en ${lib(s2)}`).join(', ')}`, classe: 'principal', valeur: 'etaler' } : null,
    ].filter(Boolean), { large: true });
    try {
      if (choix === 'etaler') {
        const lignes = [libre > 0 ? await poserDuree(m, w, id, libre) : null];
        if (!libre) { const reste2 = idsCase(c).filter((y) => y !== id); lignes[0] = avecD({ semaine: w, ...versCols(reste2), texte: reste2.length ? c.texte || '' : '' }, garderDurees(dureesDe(c), reste2)); }
        for (const [s2, l] of etalement) lignes.push(await poserDuree(m, s2, id, l));
        await enregistrerCases(m, lignes.filter(Boolean)); toast('Séance étalée sur les semaines suivantes');
      } else if (choix === 'partie') { await enregistrerCases(m, [await poserDuree(m, w, id, libre)]); toast(`${heures(libre)} placées : le reste de la séance est encore à placer`); }
      else if (choix === 'agrandir') { await enregistrerCases(m, [{ ...(await poserDuree(m, w, id, voulue)), duree_creneau: agrandir }]); toast(`Créneau de la ${lib(w)} agrandi à ${heures(agrandir)}`); }
      else if (choix === 'entiere') {
        const reste2 = idsCase(c).filter((y) => y !== id);
        await enregistrerCases(m, [avecD({ semaine: w, ...versCols(reste2), texte: reste2.length ? c.texte || '' : '' }, garderDurees(dureesDe(c), reste2)), await poserDuree(m, entiere, id, voulue)]);
        toast(`Séance placée en ${lib(entiere)}`);
      } else if (choix === 'annuler') { await db.rpc('annuler', { promo: P.id, tables: TABLES_ANNULER.progression }); await charger(); toast('Placement annulé'); }
      else toast('Séance placée sans durée : cliquez la case pour la régler');
    } catch (e) { erreur(e); }
    dessiner();
  }
  // repartir d'une progression vierge pour une matière (toutes ses semaines, cette promotion), après confirmation
  async function viergeMatiere(m) {
    const n = [...cases.values()].filter((c) => c.matiere_id === m.id).length;
    if (!n) { toast(`La progression de ${m.nom} est déjà vierge`); return; }
    const nb = placeesDe(m).size;
    if (!(await confirmer('Repartir d’une progression vierge', `Vider toute la progression de ${m.nom} pour la promotion ${P.libelle} ? ${nb ? `Ses ${nb} séance(s) placée(s) retournent dans « Séances à placer » ; ` : ''}les évaluations, CCF, examens blancs, textes, notes, durées et blocages de ses semaines sont effacés. Le séquençage et les autres matières ne changent pas. (Le bouton « ↶ Annuler » peut tout remettre.)`, 'Vider la progression'))) return;
    try {
      await db.supprimer('progression_cases', m.id, `promotion_id=eq.${P.id}&matiere_id`);
      for (const k of [...cases.keys()]) if (cases.get(k).matiere_id === m.id) cases.delete(k);
      toast(`Progression de ${m.nom} vidée`); dessiner();
    } catch (e) { erreur(e); }
  }
  // éléments : enregistrer ceux d'une semaine, en déplacer un, le consulter
  async function majElements(m, w, liste, message) {
    try { await enregistrerCases(m, [{ semaine: w, elements: liste }]); if (message) toast(message); dessiner(); } catch (e) { erreur(e); }
  }
  async function deplacerElement(m, de, vers, id) {
    if (de === vers) return;
    const el = elementsDe(caseDe(m, de)).find((x) => x.id === id); if (!el) return;
    try {
      await enregistrerCases(m, [{ semaine: de, elements: elementsDe(caseDe(m, de)).filter((x) => x.id !== id) }, { semaine: vers, elements: [...elementsDe(caseDe(m, vers)), el] }]);
      toast(`${libElement(el)} déplacé en S${semaineIso(lundi(vers))}`); dessiner();
    } catch (e) { erreur(e); }
  }
  function voirElement(el) {
    fenetre(libElement(el), h('div', { class: 'formulaire' }, el.duree ? h('p', {}, h('b', {}, 'Durée : '), heures(Number(el.duree))) : null,
      el.description ? h('p', { class: 'texte-maison' }, el.description) : h('p', { class: 'gris' }, 'Pas de description.')), [{ texte: 'Fermer', classe: 'principal', valeur: true }]);
  }
  // fenêtre d'un élément (nouveau ou à modifier) : nom, durée, description
  async function editerElement(type, el = {}) {
    const [ico, nomType] = TYPES_EL[type] || TYPES_EL.texte;
    const nom = h('input', { class: 'champ', value: el.nom ?? (type === 'texte' ? '' : nomType), placeholder: type === 'texte' ? 'ex. Révisions, intervenant, visite…' : 'ex. ' + nomType + ' séquence 2' });
    const duree = h('select', { class: 'champ' }, h('option', { value: '' }, '— non précisée —'), DEMI.map((v) => h('option', { value: v, selected: Number(el.duree) === v }, heures(v))));
    const desc = h('textarea', { class: 'champ', rows: 4, placeholder: 'Description (contenu, consignes, matériel, salle…)' }); desc.value = el.description || '';
    const ok = await fenetre(`${ico} ${el.id ? 'Modifier' : 'Ajouter'} : ${nomType}`, h('div', { class: 'formulaire' },
      h('label', { class: 'large' }, 'Nom', nom), h('label', {}, 'Durée', duree), h('label', { class: 'large' }, 'Description', desc)),
      [{ texte: 'Annuler', valeur: false }, { texte: el.id ? 'Enregistrer' : 'Ajouter', classe: 'principal', action: () => { if (!nom.value.trim()) throw new Error('Donnez un nom.'); return true; } }]);
    if (!ok) return null;
    return { id: el.id || 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), type, nom: nom.value.trim().slice(0, 200), duree: duree.value ? Number(duree.value) : null, description: desc.value.trim().slice(0, 2000) };
  }
  // retirer une seule séance d'une semaine qui en a plusieurs : les autres restent
  async function retirerUne(m, w, id) {
    const c = caseDe(m, w); if (!c) return;
    if (bloquee(m, w)) return erreur(erreurBloquee());
    const reste = idsCase(c).filter((x) => x !== id);
    try { await enregistrerCases(m, [avecD({ semaine: w, ...versCols(reste), texte: reste.length ? c.texte || '' : '' }, garderDurees(dureesDe(c), reste))]); toast('Séance retirée de cette semaine'); dessiner(); }
    catch (e) { erreur(e); }
  }
  // pendant un glisser depuis la progression : barre « retirer » en bas de l'écran ; la séance glissée (ou toutes celles de la
  // case si on glisse la 1re) quitte cette semaine et, si elle n'est placée nulle part ailleurs, retourne dans « Séances à placer »
  function barreRetrait() {
    document.querySelector('.depot-retrait')?.remove();
    const b = h('div', { class: 'depot-retrait' }, '🗑  Déposer ici pour retirer de cette semaine');
    b.addEventListener('dragover', (e) => { if (glisse && !glisse.nouvelle) { e.preventDefault(); b.classList.add('cible'); } });
    b.addEventListener('dragleave', () => b.classList.remove('cible'));
    b.addEventListener('drop', async (e) => {
      e.preventDefault(); const g = glisse; glisse = null; b.remove(); zone.classList.remove('en-glisse');
      if (!g || g.nouvelle || g.w === null || g.w === undefined) return;
      const c = caseDe(g.m, g.w); if (!c) return;
      if (g.element) { await majElements(g.m, g.w, elementsDe(c).filter((x) => x.id !== g.element), 'Élément retiré de cette semaine'); return; }
      const n = idsCase(c).length, reste = g.seule ? idsCase(c).filter((id) => id !== g.seule) : [];
      try {
        await enregistrerCases(g.m, [avecD({ semaine: g.w, ...versCols(reste), texte: reste.length ? c.texte || '' : '', ...('bloquee' in c ? { bloquee: reste.length ? !!c.bloquee : false } : {}) }, garderDurees(dureesDe(c), reste))]);
        toast(g.seule || n === 1 ? 'Séance retirée de cette semaine' : n ? 'Séances retirées de cette semaine' : 'Retiré de cette semaine'); dessiner();
      } catch (x) { erreur(x); }
    });
    return b;
  }
  // seule : une séance seule (2e à 4e séance d'une case) qui rejoint une autre semaine sans emporter les autres
  function glisserDepuis(el, m, w, nouvelle = null, seule = null, element = null) {
    el.addEventListener('dragstart', (e) => {
      glisse = { m, w: typeof w === 'function' ? w() : w, nouvelle, seule, element }; el.classList.add('glisse');
      setTimeout(() => { zone.classList.add('en-glisse'); if (!nouvelle) document.body.append(barreRetrait()); }, 0);   // après le début du glisser (sinon Chrome l'annule)
      e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'seance'); e.stopPropagation(); });
    el.addEventListener('dragend', () => { el.classList.remove('glisse'); zone.classList.remove('en-glisse'); document.querySelector('.depot-retrait')?.remove(); zone.querySelectorAll('.cible').forEach((x) => x.classList.remove('cible')); });
    el.addEventListener('click', (e) => { if (el.classList.contains('glisse')) e.stopPropagation(); });
  }

  // séances de la matière pas encore placées (affichées quand une seule matière est choisie)
  function aPlacer(m) {
    const placees = placeesDe(m);
    const liste = seancesDe(m).filter((x) => !placees.has(x.id));
    const modif = ctx.enseigne(m.id);
    return h('section', { class: 'a-placer', style: { '--couleur': m.couleur } },
      h('h2', {}, `Séances à placer (${liste.length})`),
      liste.length ? h('div', { class: 'puces' }, liste.map((x) => {
        const p = h('div', { class: 'puce', draggable: modif ? 'true' : null, title: x.objectif_inter || '' }, h('b', {}, num(x)), ' ', x.titre || 'Séance sans titre');
        if (modif) glisserDepuis(p, m, null, x.id);
        return p;
      })) : h('p', { class: 'aide' }, 'Toutes les séances du séquençage sont placées.'));
  }

  // ------------------------------------------------------------------------------------- fenêtres
  async function ouvrirCase(m, w) {
    if (eleve) { const x = seanceDe(m, w); if (x) eleve.ouvrir(x.id); return; }
    const modif = ctx.enseigne(m.id);
    const c = caseDe(m, w) || {};
    const vac = semaines.get(w)?.vacances;
    const liste = seancesDe(m);
    const ou = new Map();
    for (const x of cases.values()) if (x.matiere_id === m.id) idsCase(x).forEach((id) => ou.set(id, (ou.get(id) || []).concat('S' + semaineIso(lundi(x.semaine)))));
    const choix = h('select', { class: 'champ', disabled: !modif },
      h('option', { value: '' }, '— aucune séance —'),
      [...new Map(liste.map((x) => [x.seq.id, x.seq])).values()].map((sq) => h('optgroup', { label: libSeq(sq) },
        liste.filter((x) => x.seq.id === sq.id).map((x) => h('option', { value: x.id, selected: x.id === c.seance_id },
          `${num(x)} – ${x.titre || 'sans titre'}${ou.has(x.id) ? '   (placée : ' + ou.get(x.id).join(', ') + ')' : ''}`)))));
    // 2e, 3e, 4e séances de la même semaine (une séance déjà placée la semaine d'avant s'y prolonge)
    const ORD = ['', 'Deuxième', 'Troisième', 'Quatrième'];
    const autres = [1, 2, 3].slice(0, maxSeances - 1).map((k) => h('select', { class: 'champ', disabled: !modif },
      h('option', { value: '' }, '— aucune —'),
      [...new Map(liste.map((x) => [x.seq.id, x.seq])).values()].map((sq) => h('optgroup', { label: libSeq(sq) },
        liste.filter((x) => x.seq.id === sq.id).map((x) => h('option', { value: x.id, selected: x.id === c[COLS[k]] },
          `${num(x)} – ${x.titre || 'sans titre'}${ou.has(x.id) ? '   (placée : ' + ou.get(x.id).join(', ') + ')' : ''}`))))));
    // durée de chaque séance cette semaine (0,5 h à 8 h) et durée du créneau (1 h à 8 h)
    const dC = dureesDe(c);
    const selDuree = (sel) => h('select', { class: 'champ duree-sel', disabled: !modif, 'aria-label': 'Durée cette semaine', title: 'Durée de la séance cette semaine' },
      h('option', { value: '' }, '— durée'), DEMI.map((v) => h('option', { value: v, selected: Number(dC[Number(sel.value)]) === v }, heures(v))));
    const durees = avecDurees ? [choix, ...autres].map(selDuree) : [];
    const avecDuree = (sel, i) => (avecDurees ? h('div', { class: 'seance-duree' }, sel, durees[i]) : sel);
    const reste = h('p', { class: 'aide reste-duree' });
    const creneau = avecDurees ? h('select', { class: 'champ', disabled: !modif }, h('option', { value: '' }, m.duree_creneau ? `par défaut de la matière (${heures(Number(m.duree_creneau))})` : '— non précisée —'),
      HEURES.map((v) => h('option', { value: v, selected: Number(c.duree_creneau) === v }, heures(v)))) : null;
    const creneauEff = () => Number(creneau?.value) || Number(m.duree_creneau) || 0;
    const majReste = () => {
      if (!avecDurees) return;
      const l = [choix, ...autres].map((sel, i) => ({ x: seances.get(Number(sel.value)), d: Number(durees[i].value) || 0 })).filter((o) => o.x);
      const tot = l.reduce((t, o) => t + o.d, 0) + els.reduce((t, e) => t + (Number(e.duree) || 0), 0);
      vider(reste, l.map((o) => { const ail = placeAilleurs(m, o.x.id, w), max = Number(o.x.duree) || 0;
        return h('span', { class: max && ail + o.d > max ? 'trop' : '' }, `${num(o.x)} : ${heures(ail + o.d)} placées${max ? ' / ' + heures(max) + ' au séquençage' : ''}`); }),
        creneauEff() && tot ? h('span', { class: tot > creneauEff() ? 'trop' : '' }, `Semaine : ${heures(tot)} / créneau de ${heures(creneauEff())}`) : null);
    };
    [choix, ...autres].forEach((sel, i) => sel.addEventListener('change', () => { if (durees[i]) durees[i].value = ''; majReste(); }));
    durees.forEach((d) => d.addEventListener('change', majReste)); creneau?.addEventListener('change', majReste);
    const zonesAutres = autres.map((sel, i) => h('label', { class: 'deuxieme-seance' }, `${ORD[i + 1]} séance la même semaine (facultatif)`, avecDuree(sel, i + 1)));
    const zone2 = h('div', {}, zonesAutres, maxSeances > 2 ? h('p', { class: 'aide' }, 'Jusqu’à 4 séances la même semaine. Pour qu’une séance s’étende sur plusieurs semaines, choisissez-la aussi dans les semaines suivantes (ou « Prolonger d’une semaine »).') : null);
    const majZone2 = () => {
      zone2.style.display = choix.value ? '' : 'none';
      // une liste n'apparaît que si la précédente est remplie
      zonesAutres.forEach((z, i) => { z.style.display = i === 0 || autres[i - 1].value ? '' : 'none'; });
    };
    autres.forEach((sel) => sel.addEventListener('change', majZone2));
    const libre = h('input', { class: 'champ', value: c.seance_id ? '' : (c.texte || ''), placeholder: 'ex. révisions, évaluation, intervenant…', readonly: !modif });
    // autres éléments de la semaine (enregistrés avec le bouton Enregistrer de la fenêtre)
    let els = elementsDe(c).map((e) => ({ ...e }));
    const zoneEls = h('div', { class: 'elements-case' });
    const dessinerEls = () => vider(zoneEls,
      h('div', { class: 'lib-form' }, 'Autres éléments de la semaine'),
      els.length ? h('ul', { class: 'liste-elements' }, els.map((e) => h('li', {}, h('span', {}, `${TYPES_EL[e.type]?.[0] || '•'} `, h('b', {}, e.nom), e.duree ? ` · ${heures(Number(e.duree))}` : ''),
        e.description ? h('small', { class: 'gris' }, ' — ' + (e.description.length > 80 ? e.description.slice(0, 79) + '…' : e.description)) : null,
        modif && !verrouEls ? [h('button', { class: 'lien petit', type: 'button', onclick: async () => { const n = await editerElement(e.type, e); if (n) { els = els.map((x) => (x.id === e.id ? n : x)); dessinerEls(); majReste(); } } }, '✎'),
          h('button', { class: 'lien petit', type: 'button', onclick: () => { els = els.filter((x) => x.id !== e.id); dessinerEls(); majReste(); } }, '✖')] : null))) : null,
      modif && !verrouEls ? h('div', { class: 'boutons-detail' }, Object.entries(TYPES_EL).map(([t, [ico, nomT]]) => h('button', { class: 'btn petit', type: 'button',
        onclick: async () => { const n = await editerElement(t); if (n) { els.push(n); dessinerEls(); majReste(); } } }, `＋ ${ico} ${nomT}`))) : null);
    const verrouEls = false;
    const note = h('textarea', { class: 'champ', rows: 3, placeholder: 'Note de la semaine (visible par tous)', readonly: !modif });
    note.value = c.note || '';
    const infos = h('div', { class: 'infos-seance' });
    const montrer = () => {
      const x = seances.get(Number(choix.value));
      vider(infos, x ? [
        h('p', {}, x.seq.hors ? h('b', {}, 'Hors séquence') : [h('b', {}, `Séquence ${x.seq.numero} : `), x.seq.intitule || '']),
        x.objectif_inter ? h('p', {}, h('b', {}, 'Objectif intermédiaire : '), x.objectif_inter) : null,
        x.objectifs_ops ? h('div', { class: 'ops' }, h('b', {}, 'Objectifs opérationnels'), h('pre', {}, x.objectifs_ops)) : null,
        (x.competences || []).length ? h('p', {}, h('b', {}, 'Compétences : '), x.competences.map((k) => `${k} ${ref.comp[k]?.libelle_court || ''}`).join(' · ')) : null,
        (x.savoirs || []).length ? h('p', {}, h('b', {}, 'Savoirs : '), x.savoirs.map((k) => `${k} ${ref.sav[k]?.libelle_court || ''}`).join(' · ')) : null,
        (x.prerequis || []).length ? h('div', {}, h('b', {}, 'Prérequis : '), etatPrerequis(x).map((p) => h('div', { class: p.ok ? 'pre-ok' : 'pre-ko' },
          `${p.ok ? '✔' : '⚠'} ${etiq(p.y)} ${p.y.titre || ''} — ${p.dy === null ? 'pas encore placée' : 'placée ' + libSemaine(p.dy)}`))) : null,
        x.prerequis_texte ? h('p', {}, h('b', {}, 'Autres prérequis : '), x.prerequis_texte) : null,
      ] : []);
    };
    choix.addEventListener('change', () => { if (choix.value) libre.value = ''; majReste(); autres.forEach((sel) => { if (sel.value === choix.value) sel.value = ''; }); majZone2(); montrer(); });
    majZone2(); majReste(); dessinerEls();
    libre.addEventListener('input', () => { if (libre.value) { choix.value = ''; autres.forEach((sel) => { sel.value = ''; }); majZone2(); montrer(); } });
    montrer();
    const boutons = [];
    const verrou = !!c.bloquee;
    const cbVerrou = h('input', { type: 'checkbox', checked: verrou, disabled: !modif || !!vac });
    const zoneVerrou = (c.seance_id || c.texte) && !vac ? h('div', { class: 'zone-verrou' + (verrou ? ' actif' : '') },
      h('label', { class: 'interrupteur' }, cbVerrou, '🔒 Bloquer cette séance à cette date'),
      h('p', { class: 'aide' }, verrou ? 'Elle ne bouge plus : quand vous déplacez, insérez ou décalez d’autres séances, elles passent avant ou après elle. Décochez pour pouvoir la modifier ou la déplacer.'
        : 'Une séance bloquée garde sa ou ses semaines quoi qu’on fasse : les autres séances se décalent autour d’elle.')) : null;
    if (verrou) { choix.disabled = true; autres.forEach((sel) => { sel.disabled = true; }); libre.readOnly = true; }
    if (modif && !vac && verrou) {
      boutons.push({ texte: 'Annuler', valeur: false });
      boutons.push({ texte: 'Enregistrer', classe: 'principal', action: async () => {
        if (note.value.trim() !== (c.note || '')) await enregistrerCases(m, [{ semaine: w, note: note.value.trim() }]);
        if (avecElements && JSON.stringify(els) !== JSON.stringify(elementsDe(c))) await enregistrerCases(m, [{ semaine: w, elements: els }]);
        if (!cbVerrou.checked) await basculerBlocage(m, w, false); else toast('Enregistré');
        dessiner(); return true;
      } });
    } else if (modif && !vac) {
      if (c.seance_id || c.texte) boutons.push({ texte: estSuite(m, w) ? '✖  Supprimer cette suite' : '✖  Retirer de la progression', classe: 'gauche danger-texte',
        action: async () => (await demanderRetrait(m, w)) ? true : false });
      if (c.seance_id || c.texte) {
        const T = semainesCours(), v = T.map((x) => cleDe(m, x)), i0 = estSuite(m, w) ? T.indexOf(w) : debutBloc(m, T, v, w);
        boutons.push({ texte: '⇣  Décaler d’une semaine (et la suite)', classe: 'gauche', action: async () => { await decaler(m, w, +1); return true; } });
        if (i0 > 0 && !v[i0 - 1]) boutons.push({ texte: '⇡  Avancer d’une semaine (et la suite)', classe: 'gauche', action: async () => { await decaler(m, w, -1); return true; } });
      }
      // une seule des séances de la semaine se prolonge sur la semaine de cours suivante (ajoutée à cette semaine-là)
      if (idsCase(c).length > 1) boutons.push({ texte: '↦  Prolonger une seule séance', classe: 'gauche', action: async () => {
        const T = semainesCours(), wS = T[T.indexOf(w) + 1];
        if (wS === undefined) throw new Error('Pas de semaine de cours après celle-ci.');
        const cS = caseDe(m, wS), idsS = idsCase(cS);
        if (cS?.texte && !idsS.length) throw new Error(`La semaine suivante contient « ${cS.texte} » : retirez-le d’abord.`);
        const sel = h('select', { class: 'champ' }, idsCase(c).filter((id) => seances.has(id) && !idsS.includes(id)).map((id) => h('option', { value: id }, `${num(seances.get(id))} – ${seances.get(id).titre || ''}`)));
        if (!sel.options.length) throw new Error('Ces séances sont déjà toutes placées la semaine suivante.');
        if (idsS.length >= maxSeances) throw new Error(`La semaine suivante a déjà ${maxSeances} séances.`);
        const ok = await fenetre('Prolonger une séance', h('div', { class: 'formulaire' }, h('p', { class: 'aide large' }, `Elle sera aussi placée la semaine suivante (${libSemaine(wS)}), à côté de ce qui s’y trouve déjà.`), h('label', { class: 'large' }, 'Séance', sel)),
          [{ texte: 'Annuler', valeur: false }, { texte: 'Prolonger', classe: 'principal', valeur: true }]);
        if (!ok) return false;
        await enregistrerCases(m, [{ semaine: wS, ...versCols([...idsS, Number(sel.value)]), texte: '' }]);
        toast('Séance prolongée sur la semaine suivante'); dessiner(); return true;
      } });
      if (c.seance_id || c.texte) boutons.push({ texte: idsCase(c).length > 1 ? 'Prolonger toute la semaine' : 'Prolonger d’une semaine', classe: 'gauche', action: async () => {
        const T = semainesCours(); let i = T.indexOf(w);
        while (i < T.length - 1 && cleDe(m, T[i + 1]) === cleDe(m, w)) i++;
        if (i >= T.length - 1) throw new Error('Pas de semaine de cours après celle-ci.');
        await inserer(m, T[i + 1], cleDe(m, w), 'Séance prolongée d’une semaine');
        return true;
      } });
      boutons.push({ texte: 'Annuler', valeur: false });
      boutons.push({ texte: 'Enregistrer', classe: 'principal', action: async () => {
        const sels = [choix, ...autres], ids = sels.map((sel) => sel.value).filter(Boolean).map(Number);
        if (new Set(ids).size < ids.length) throw new Error('Choisissez des séances différentes.');
        let nv = ids.length ? { ...versCols(ids), texte: '' } : { ...versCols([]), texte: libre.value.trim() };
        if (avecElements) nv = { ...nv, elements: els };
        if (avecDurees) {
          const d = {}; sels.forEach((sel, i) => { if (sel.value && durees[i].value) d[sel.value] = Number(durees[i].value); });
          for (const id of ids) { const x = seances.get(id), max = Number(x?.duree) || 0, tot = placeAilleurs(m, id, w) + (d[id] || 0);
            if (max && tot > max) throw new Error(`${num(x)} : ${heures(tot)} placées en tout, plus que les ${heures(max)} prévues au séquençage. Réduisez la durée.`); }
          const tot = Object.values(d).reduce((a, b) => a + b, 0) + els.reduce((t, e) => t + (Number(e.duree) || 0), 0);
          if (creneauEff() && tot > creneauEff()) throw new Error(`Les séances de la semaine font ${heures(tot)}, plus que le créneau de ${heures(creneauEff())}.`);
          nv = { ...nv, durees: d, duree_creneau: creneau.value ? Number(creneau.value) : null };
        }
        await enregistrerCases(m, [{ semaine: w, ...nv, note: note.value.trim() }]);
        if (cbVerrou.checked && (nv.seance_id || nv.texte)) await basculerBlocage(m, w, true); else toast('Enregistré');
        dessiner();
        // séance ajoutée sans durée choisie : la durée du séquençage est placée (avec proposition si elle dépasse le créneau)
        if (avecDurees) setTimeout(async () => { for (const id of ids.filter((x) => !(nv.durees || {})[x])) await completerDuree(m, w, id); }, 0);
        return true;
      } });
    } else boutons.push({ texte: 'Fermer', valeur: false });
    const com = c.seance_id && seances.has(c.seance_id) ? blocCommentaires(seances.get(c.seance_id)) : null;
    const outils = c.seance_id && seances.has(c.seance_id) ? outilsSeance(m, seances.get(c.seance_id)) : null;
    await fenetre(`${m.nom} · ${libSemaine(w)}`, h('div', { class: 'formulaire etroit' },
      vac ? h('p', { class: 'aide' }, `Semaine « ${vac} » : pas de séance.`) : null,
      !modif ? h('p', { class: 'aide' }, 'Consultation seule : vous n’enseignez pas cette matière.') : null,
      vac ? null : h('label', {}, 'Séance', avecDuree(choix, 0)), vac ? null : zone2, vac || !avecDurees ? null : reste,
      vac || (avecElements && !c.texte) ? null : h('label', {}, 'ou texte libre', libre),
      vac || !avecElements ? null : zoneEls,
      vac || !avecDurees ? null : h('label', {}, 'Durée du créneau de la matière cette semaine', creneau),
      zoneVerrou, h('label', {}, 'Note', note), infos, outils, com?.el), boutons, { large: true });
    if (com?.change()) dessiner();
  }

  // séance faite (progression réelle) et texte du cahier de textes (Pronote)
  function outilsSeance(m, x) {
    const el = h('div', { class: 'outils-seance' });
    const dessinerO = () => {
      const f = faites?.get(x.id), peut = faites && ctx.peutEcrire() && ctx.enseigne(m.id);
      const cb = h('input', { type: 'checkbox', checked: !!f, disabled: !peut, onchange: async () => {
        try {
          if (f) { await db.supprimer('seances_realisees', f.id); faites.delete(x.id); toast('Séance de nouveau « à faire »'); }
          else { const [r] = await db.ajouter('seances_realisees', [{ promotion_id: P.id, seance_id: x.id }]); faites.set(x.id, r); toast('Séance marquée comme faite'); }
          dessinerO(); dessiner();
        } catch (e) { erreur(e); }
      } });
      vider(el, faites ? h('label', { class: 'interrupteur' }, cb, f ? `Séance ${num(x)} faite le ${dateFr(f.fait_le)}` : `Séance ${num(x)} faite`) : null,
        h('button', { class: 'btn petit', type: 'button', onclick: async () => {
          const fi = (await db.lire('fiches_seance', `seance_id=eq.${x.id}&select=maison_avant,maison_apres`).catch(() => []))[0];
          ouvrirCahier(x, m, fi, ctx.codeMat(m), (k) => `${k} ${ref.sav[k]?.libelle_court || ''}`.trim());
        } }, '📋 Cahier de textes (Pronote)'));
    };
    dessinerO();
    return el;
  }

  // commentaires d'une séance : chaque enseignant peut en ajouter, visibles par tous ou par lui seul
  function blocCommentaires(x) {
    let change = false;
    const el = h('section', { class: 'commentaires' });
    const quand = (d) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
    function dessinerCom() {
      const liste = commentaires.get(x.id) || [];
      const texte = h('textarea', { class: 'champ', rows: 2, placeholder: 'Votre commentaire sur cette séance (déroulement, difficultés, à modifier l’an prochain…)' });
      const prive = h('input', { type: 'checkbox' });
      vider(el, h('h3', {}, `Commentaires sur la séance ${num(x)}`),
        liste.length ? h('ul', { class: 'liste-com' }, liste.map((k) => {
          const moi = k.auteur === ctx.profil.id;
          return h('li', { class: k.prive ? 'prive' : '' },
            h('div', { class: 'tete-com' }, h('b', {}, k.auteur_nom || '—'), ' · ', quand(k.cree_le),
              k.prive ? h('span', { class: 'badge-prive', title: 'Visible par vous seul' }, '🔒 privé') : null,
              moi ? h('button', { class: 'lien petit', type: 'button', onclick: () => modifier(k) }, 'modifier') : null,
              moi || (ctx.estAdmin() && !k.prive) ? h('button', { class: 'icone petit', type: 'button', title: 'Supprimer le commentaire', onclick: () => supprimer(k) }, '✖') : null),
            h('div', { class: 'texte-com' }, k.texte));
        })) : h('p', { class: 'aide' }, 'Aucun commentaire pour cette séance.'),
        ctx.peutEcrire() ? h('div', { class: 'ajout-com' }, texte,
          h('div', { class: 'ligne-com' }, h('label', { class: 'interrupteur' }, prive, 'Visible par moi seul'),
            h('button', { class: 'btn petit principal', type: 'button', onclick: async () => {
              if (!texte.value.trim()) return erreur(new Error('Écrivez d’abord le commentaire.'));
              try {
                const k = await db.ajouter('commentaires', { promotion_id: P.id, seance_id: x.id, texte: texte.value.trim(), prive: prive.checked });
                commentaires.set(x.id, (commentaires.get(x.id) || []).concat(k)); change = true; toast('Commentaire ajouté'); dessinerCom();
              } catch (e) { erreur(e); }
            } }, 'Ajouter le commentaire'))) : null);
    }
    async function modifier(k) {
      const t = h('textarea', { class: 'champ', rows: 4 }); t.value = k.texte;
      const p = h('input', { type: 'checkbox', checked: k.prive });
      const r = await fenetre('Modifier le commentaire', h('div', { class: 'formulaire' }, t, h('label', { class: 'interrupteur' }, p, 'Visible par moi seul')),
        [{ texte: 'Annuler', valeur: false }, { texte: 'Enregistrer', classe: 'principal', action: async () => {
          if (!t.value.trim()) throw new Error('Le commentaire est vide (pour l’effacer : ✖).');
          return db.modifier('commentaires', k.id, { texte: t.value.trim(), prive: p.checked });
        } }]);
      if (r) { Object.assign(k, r); change = true; dessinerCom(); }
    }
    async function supprimer(k) {
      if (!(await confirmer('Supprimer le commentaire', 'Supprimer définitivement ce commentaire ?', 'Supprimer'))) return;
      try {
        await db.supprimer('commentaires', k.id);
        commentaires.set(x.id, (commentaires.get(x.id) || []).filter((y) => y.id !== k.id)); change = true; dessinerCom();
      } catch (e) { erreur(e); }
    }
    dessinerCom();
    return { el, change: () => change };
  }

  async function choisirEvenement(w, k) {
    if (!calendrierModifiable) return;
    const j = w * 7 + k, actuel = jours.get(j) || '';
    const autre = h('input', { class: 'champ', value: EVENEMENTS.includes(actuel) ? '' : actuel, placeholder: 'ex. Visite salon, journée intégration…' });
    const r = await fenetre(`Évènement du ${jourDe(w, k).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}`,
      h('div', { class: 'formulaire etroit' }, h('p', { class: 'aide' }, 'Choisir un évènement en bas, ou en saisir un autre :'),
        h('label', {}, 'Autre évènement (texte libre)', autre)),
      [...EVENEMENTS.map((e) => ({ texte: e, classe: e === actuel ? 'principal' : '', valeur: e })),
        actuel ? { texte: 'Effacer', classe: 'danger', valeur: '\u0000' } : null,
        { texte: 'Enregistrer le texte', classe: 'principal', action: () => autre.value.trim() || '\u0000' }].filter(Boolean));
    if (r === null || r === false || r === undefined) return;
    try { await majJour(j, r === '\u0000' ? '' : r); toast('Enregistré'); dessiner(); } catch (e) { erreur(e); }
  }

  await charger();
  dessiner();
}
