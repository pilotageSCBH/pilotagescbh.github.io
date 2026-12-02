// Contrat d'évaluation (sommatif d'une séquence ou formatif d'une séance) : en-tête, critères, grille de notation des élèves.
// Note de 0 à 5 (ou NE) par critère ; moyenne pondérée par les coefficients :
//   < 2 → NA (non acquis) · 2 à < 4 → EVA (en voie d'acquisition) · ≥ 4 → A (acquis) · aucune note → NE.
import { concerne } from '../redoublants.js';
import { db } from '../api.js';
import { h, vider, champ, toast, erreur, confirmer, dateFr, fenetre } from '../ui.js';
import { empileH, colonnes, carteGraph } from '../graphiques.js';
import { boutonIA, champs, aEcrire, resume } from '../ia.js';

export const FORMES = ['Devoir surveillé', 'Travaux pratiques', 'QCM', 'Exposé oral', 'Dossier', 'Étude de cas', 'Mise en situation'];
export const LIEUX = ['En salle', 'En atelier', 'En extérieur', 'À la maison'];
export const ORGAS = ['Individuel', 'Binôme', 'Demi-classe', 'Classe entière'];

export function niveau(n) {
  if (n === null || n === undefined) return { code: 'NE', lib: 'non évalué' };
  if (n < 2) return { code: 'NA', lib: 'non acquis' };
  if (n < 4) return { code: 'EVA', lib: 'en voie d’acquisition' };
  return { code: 'A', lib: 'acquis' };
}
// notes d'un critère : 0 à 5 par demi-points (valeur enregistrée « 2.5 », affichée « 2,5 »), ou NE (non évalué)
export const VALEURS_NOTE = ['0', '0.5', '1', '1.5', '2', '2.5', '3', '3.5', '4', '4.5', '5'];
export const libNote = (v) => String(v ?? '').replace('.', ',');
// note finale sur 20 d'une fiche contrat : moyenne sur 5 × 4 (affichée avec une décimale)
export const sur20 = (f) => (f === null || f === undefined ? null : f * 4);
export const arrondi = (n) => (n === null ? '' : String(Math.round(n * 10) / 10).replace('.', ','));
// moyenne pondérée des notes (0 à 5) d'un élève sur une liste de critères ; null si aucune note chiffrée
export function moyenne(criteres, notes, eleveId) {
  let s = 0, c = 0;
  for (const k of criteres) {
    const v = notes.get(`${k.id}:${eleveId}`);
    if (v === undefined || v === 'NE' || v === '') continue;
    const co = Number(k.coefficient) || 0;
    s += Number(v) * co; c += co;
  }
  return c > 0 ? s / c : null;
}

// zone : élément où dessiner ; opts : {type, id (séquence ou séance), modif, ctx, titreGroupe(groupe) → {code, libelle}}
export async function dessinerContrat(zone, opts) {
  const { type, ctx, modif } = opts;
  const champCle = type === 'sommatif' ? 'sequence_id' : 'seance_id';
  const libre = !!opts.contratId;   // contrat hors séquence (rattaché à une promotion et une matière)
  let contrat = (await db.lire('contrats', libre ? `id=eq.${opts.contratId}` : `type=eq.${type}&${champCle}=eq.${opts.id}`))[0];
  if (!contrat && modif && !libre) {
    try { const id = await db.rpc(type === 'sommatif' ? 'contrat_sommatif' : 'contrat_formatif', type === 'sommatif' ? { s: opts.id } : { x: opts.id });
      contrat = (await db.lire('contrats', `id=eq.${id}`))[0]; } catch (e) { erreur(e); }
  }
  if (!contrat) { vider(zone, h('p', { class: 'vide' }, 'Le contrat n’a pas encore été créé par l’enseignant de la matière.')); return; }
  const eleves = (await db.lire('eleves', `promotion_id=eq.${ctx.promo.id}&order=nom,prenom`)).filter((e) => !e.arret);
  let criteres = await db.lire('criteres', `contrat_id=eq.${contrat.id}&order=groupe_ordre,ordre,id`);
  const notesL = criteres.length ? await db.lire('notes', `critere_id=in.(${criteres.map((k) => k.id).join(',')})&order=critere_id,eleve_id`) : [];
  const notes = new Map(notesL.map((n) => [`${n.critere_id}:${n.eleve_id}`, n.valeur]));
  let voirRetires = false;
  // sous-critères (script 60) : notés de 0 à 5 ; la note du critère en est la moyenne (calculée par la base)
  let sous = null, notesSous = new Map();
  async function chargerSous() {
    if (!criteres.length) { sous = []; return; }
    sous = await db.lire('sous_criteres', `critere_id=in.(${criteres.map((k) => k.id).join(',')})&order=critere_id,ordre,id`).catch(() => null);
    if (sous?.length) notesSous = new Map((await db.lire('notes_sous', `sous_critere_id=in.(${sous.map((x) => x.id).join(',')})`)).map((n) => [`s${n.sous_critere_id}:${n.eleve_id}`, n.valeur]));
  }
  await chargerSous();
  const sousDe = (k) => (sous || []).filter((x) => x.critere_id === k.id);
  // notes des critères recalculées par la base après une note de sous-critère
  async function relireNotes(k) {
    const l = await db.lire('notes', `critere_id=eq.${k.id}`);
    eleves.forEach((e) => notes.delete(`${k.id}:${e.id}`)); l.forEach((n) => notes.set(`${n.critere_id}:${n.eleve_id}`, n.valeur));
  }
  // QCM couplés à cette fiche (script 30) : null si les QCM ne sont pas installés
  let qcmCouples = ctx.peutEcrire() ? await db.lire('qcm', `contrat_id=eq.${contrat.id}&order=titre`).catch(() => null) : null;
  async function dialogueQcm() {
    const miens = (await db.lire('qcm', 'order=titre').catch(() => [])).filter((x) => x.proprietaire === ctx.profil.id && x.contrat_id !== contrat.id);
    const choix = h('select', { class: 'champ' }, h('option', { value: '' }, '— choisir un de mes QCM'), miens.map((x) => h('option', { value: x.id }, x.titre + (x.contrat_id ? ' (déjà couplé à une autre fiche)' : ''))));
    const r = await fenetre('QCM couplé à cette fiche contrat', h('div', { class: 'formulaire' },
      h('p', { class: 'aide large' }, 'Un QCM couplé pose une série de questions par critère d’évaluation de cette fiche. Ses résultats peuvent remplir automatiquement les notes de la fiche (0 à 5 par critère : part de bonnes réponses de la série).'),
      qcmCouples.length ? h('div', { class: 'large' }, h('span', { class: 'lib-form' }, 'Déjà couplés'), h('ul', {}, qcmCouples.map((x) => h('li', {}, h('a', { href: '#/qcm/' + x.id }, '📝 ' + x.titre), h('small', { class: 'gris' }, ` · ${(x.questions || []).length} question(s)`))))) : null,
      miens.length ? h('label', { class: 'large' }, 'Coupler un QCM existant', choix) : null),
    [{ texte: 'Fermer', valeur: null }, miens.length ? { texte: '🔗 Coupler', valeur: 'coupler', action: () => { if (!choix.value) throw new Error('Choisissez un QCM.'); return 'coupler'; } } : null,
      { texte: '＋ Créer un QCM couplé', classe: 'principal', valeur: 'creer' }].filter(Boolean), { large: true });
    if (r === 'creer') location.hash = '#/qcm/c-' + contrat.id;
    if (r === 'coupler') {
      try { await db.modifier('qcm', Number(choix.value), { contrat_id: contrat.id }); toast('QCM couplé : rattachez maintenant chaque question à un critère'); location.hash = '#/qcm/' + choix.value; } catch (e) { erreur(e); }
    }
  }

  const majContrat = (col) => async (v) => { await db.modifier('contrats', contrat.id, { [col]: v || (col === 'date_eval' ? null : '') }); contrat[col] = v; };
  const liste = (id, valeurs) => h('datalist', { id }, valeurs.map((v) => h('option', { value: v })));

  function dessiner() {
    const groupes = [];
    for (const k of criteres) {
      let g = groupes.find((x) => x.nom === k.groupe);
      if (!g) { g = { nom: k.groupe, ordre: k.groupe_ordre, criteres: [] }; groupes.push(g); }
      g.criteres.push(k);
    }
    groupes.sort((a, b) => a.ordre - b.ordre);
    const actifs = (g) => g.criteres.filter((k) => k.actif);
    const finale = (e) => {
      if (type === 'sommatif') {
        const ms = groupes.map((g) => moyenne(actifs(g), notes, e.id)).filter((x) => x !== null);
        return ms.length ? ms.reduce((a, b) => a + b, 0) / ms.length : null;
      }
      return moyenne(criteres.filter((k) => k.actif), notes, e.id);
    };
    const n5 = (n) => { const nv = niveau(n); return h('td', { class: 'moy niv-' + nv.code.toLowerCase(), title: nv.lib }, n === null ? 'NE' : h('span', {}, h('b', {}, nv.code), h('small', {}, arrondi(n)))); };

    const tete = h('div', { class: 'grille-infos contrat-infos' },
      h('label', {}, 'Date', champ(contrat.date_eval || '', majContrat('date_eval'), { type: 'date', lecture: !modif })),
      h('label', {}, 'Type', h('div', { class: 'valeur' }, type === 'sommatif' ? 'Évaluation sommative' : 'Évaluation formative')),
      h('label', {}, 'Forme', champ(contrat.forme, majContrat('forme'), { lecture: !modif, placeholder: 'ex. Devoir surveillé' })),
      h('label', {}, 'Lieu', champ(contrat.lieu, majContrat('lieu'), { lecture: !modif, placeholder: 'ex. En salle' })),
      h('label', {}, 'Organisation', champ(contrat.organisation, majContrat('organisation'), { lecture: !modif, placeholder: 'ex. Individuel' })),
      h('label', {}, 'Durée', champ(contrat.duree, majContrat('duree'), { lecture: !modif, placeholder: 'ex. 2 h' })),
      liste('dl-formes', FORMES), liste('dl-lieux', LIEUX), liste('dl-orgas', ORGAS));
    // listes de choix proposées (saisie libre possible)
    const inp = tete.querySelectorAll('input.champ');
    if (inp[1]) inp[1].setAttribute('list', 'dl-formes');
    if (inp[2]) inp[2].setAttribute('list', 'dl-lieux');
    if (inp[3]) inp[3].setAttribute('list', 'dl-orgas');

    const nomsEleves = eleves.map((e) => h('th', { class: 'eleve' + (concerne(e, contrat.date_eval) ? '' : ' hors') }, h('span', {}, `${e.nom} ${e.prenom}`, e.redoublant ? ' (R)' : '')));
    const lignes = [];
    for (const g of groupes) {
      const t = opts.titreGroupe(g.nom);
      lignes.push(h('tr', { class: 'groupe' },
        h('td', { colspan: 2 }, h('b', {}, t.code), t.libelle ? ' · ' + t.libelle : ''),   // plus d'ajout manuel de critère : on détaille avec des sous-critères
        eleves.map(() => h('td', {}))));
      for (const k of g.criteres) {
        if (!k.actif && !voirRetires) continue;
        lignes.push(h('tr', { class: 'critere' + (k.actif ? '' : ' retire') },
          h('td', { class: 'texte-critere' },
            // critère tiré du référentiel : texte non modifiable (on peut le retirer, ou le détailler en sous-critères)
            k.libre ? champ(k.texte, async (v) => { await db.modifier('criteres', k.id, { texte: v }); k.texte = v; }, { multi: true, lecture: !modif, placeholder: 'Critère d’évaluation observable' })
              : h('div', { class: 'texte-ref', title: modif ? 'Critère tiré du référentiel : non modifiable (✖ pour le retirer, « ＋ sous-critère » pour le détailler)' : '' }, k.texte),
            modif ? (k.actif ? h('button', { class: 'icone petit', title: 'Retirer ce critère', onclick: () => retirer(k) }, '✖')
              : h('button', { class: 'lien petit', onclick: () => remettre(k) }, 'remettre')) : null),
          h('td', { class: 'coef' }, champ(String(k.coefficient), async (v) => {
            const n = Number(String(v).replace(',', '.'));
            if (!Number.isFinite(n) || n < 0) throw new Error('Coefficient : un nombre positif.');
            await db.modifier('criteres', k.id, { coefficient: n }); k.coefficient = n; dessiner();
          }, { lecture: !modif, classe: 'centre' })),
          eleves.map((e) => (sousDe(k).length ? celluleCalculee(k, e) : celluleNote(k, e)))));
        // sous-critères du critère (notés ; la note du critère est leur moyenne)
        if (k.actif) for (const sc of sousDe(k)) {
          lignes.push(h('tr', { class: 'critere sous-critere' },
            h('td', { class: 'texte-critere' }, h('span', { class: 'puce-sous' }, '↳'),
              champ(sc.texte, async (v) => { await db.modifier('sous_criteres', sc.id, { texte: v }); sc.texte = v; }, { multi: true, lecture: !modif, placeholder: 'Sous-critère (ce qu’on observe)' }),
              modif ? h('button', { class: 'icone petit', title: 'Supprimer ce sous-critère (et ses notes)', onclick: () => supprimerSous(sc, k) }, '✖') : null),
            h('td', { class: 'coef gris' }, ''),
            eleves.map((e) => celluleNote(k, e, sc))));
        }
        if (k.actif && modif && sous !== null) lignes.push(h('tr', { class: 'ajout-sous' }, h('td', { colspan: 2 },
          h('button', { class: 'lien petit', type: 'button', title: 'Détailler ce critère en sous-critères notés : sa note sera leur moyenne', onclick: () => ajouterSous(k) }, '＋ sous-critère')), eleves.map(() => h('td', {}))));
      }
      lignes.push(h('tr', { class: 'ligne-moy' }, h('td', { colspan: 2 }, /^C\d/.test(t.code) ? `Niveau de la compétence ${t.code} (note / 5)` : type === 'sommatif' ? `Niveau · ${t.code} (note / 5)` : 'Note de l’objectif / 5'),
        eleves.map((e) => n5(moyenne(actifs(g), notes, e.id)))));
    }
    if (type === 'formatif') lignes.push(h('tr', { class: 'ligne-moy forte' }, h('td', { colspan: 2 }, libre ? 'RÉSULTAT GLOBAL (note / 5)' : 'OBJECTIF INTERMÉDIAIRE (note / 5)'), eleves.map((e) => n5(finale(e)))));
    lignes.push(h('tr', { class: 'ligne-finale' }, h('td', { colspan: 2 }, 'NOTE FINALE / 20'),
      eleves.map((e) => { const f = finale(e); return h('td', { class: 'finale' }, f === null ? '—' : arrondi(sur20(f))); })));

    vider(zone,
      tete,
      h('div', { class: 'barre-contrat' },
        h('span', { class: 'aide' }, libre
          ? 'Critères = indicateurs de performance du référentiel pour chaque compétence choisie ; rubriques et critères modifiables.'
          : type === 'sommatif'
          ? 'Critères = indicateurs de performance du référentiel pour chaque compétence de la séquence.'
          : 'Critères = résultats attendus du référentiel pour chaque objectif opérationnel de la séance.'),
        type === 'sommatif' && modif && !libre ? h('button', { class: 'btn petit', onclick: actualiser }, '↻ Ajouter les compétences ajoutées au séquençage') : null,
        modif ? h('button', { class: 'btn petit', title: 'Remettre tous les critères comme dans le référentiel', onclick: regenerer }, '↻ Régénérer les critères du référentiel') : null,
        modif && (notes.size || notesSous.size) ? h('button', { class: 'btn petit danger-texte', title: 'Effacer toutes les notes de cette fiche (« ↶ Annuler » les remet)', onclick: effacerTout }, '🧹 Effacer toutes les notes') : null,
        libre && modif ? h('button', { class: 'btn petit', onclick: ajouterCompetences }, '＋ Compétences du référentiel') : null,
        libre && modif ? h('button', { class: 'btn petit', onclick: ajouterRubrique }, '＋ Rubrique libre') : null,
        modif ? boutonIA(() => configIA(groupes), 'btn petit') : null,
        qcmCouples ? h('button', { class: 'btn petit' + (qcmCouples.length ? ' partage-actif' : ''), title: 'QCM dont les séries de questions évaluent les critères de cette fiche', onclick: dialogueQcm },
          qcmCouples.length ? `📝 ${qcmCouples.length > 1 ? qcmCouples.length + ' QCM couplés' : 'QCM couplé'}` : '📝 QCM couplé') : null,
        criteres.some((k) => !k.actif) ? h('label', { class: 'interrupteur' }, h('input', { type: 'checkbox', checked: voirRetires, onchange: (e) => { voirRetires = e.target.checked; dessiner(); } }), 'voir les critères retirés') : null),
      eleves.length ? null : h('p', { class: 'aide' }, 'Aucun élève dans cette promotion : ajoutez-les dans la page Élèves.'),
      h('div', { class: 'tableau-defile' }, h('table', { class: 'grille-notes' },
        h('thead', {}, h('tr', {}, h('th', { class: 'col-critere' }, type === 'sommatif' || libre ? 'Compétences et indicateurs de performance' : 'Objectifs opérationnels et critères d’évaluation'),
          h('th', { class: 'coef' }, 'Coef.'), nomsEleves)),
        h('tbody', {}, lignes))),
      h('div', { class: 'legende-niveaux' },
        h('span', { class: 'niv-na' }, 'NA : non acquis (0 à moins de 2 / 5)'), h('span', { class: 'niv-eva' }, 'EVA : en voie d’acquisition (2 à moins de 4)'),
        h('span', { class: 'niv-a' }, 'A : acquis (4 à 5)'), h('span', { class: 'niv-ne' }, 'NE : non évalué')),
      eleves.length && notes.size ? graphiques(groupes, actifs, finale) : null);
    zone.querySelectorAll('textarea.champ').forEach((t) => { t.style.height = 'auto'; t.style.height = Math.max(t.scrollHeight + 2, 26) + 'px'; });
  }

  // répartition des niveaux par compétence (ou objectif) et des notes finales
  function graphiques(groupes, actifs, finale) {
    const SERIES = [{ nom: 'Acquis (A)', couleur: 'var(--g-a)' }, { nom: 'En voie (EVA)', couleur: 'var(--g-eva)' }, { nom: 'Non acquis (NA)', couleur: 'var(--g-na)' }, { nom: 'Non évalué', couleur: 'var(--g-ne)' }];
    const rang = (n) => (n === null ? 3 : ['A', 'EVA', 'NA'].indexOf(niveau(n).code));
    const finales = eleves.map((e) => finale(e)).map((f) => (f === null ? null : sur20(f)));
    const T = [[0, 4], [4, 8], [8, 10], [10, 12], [12, 14], [14, 16], [16, 20.01]];
    return h('section', { class: 'graphiques ecran' },
      carteGraph(type === 'sommatif' ? 'Niveaux par compétence' : 'Niveaux par objectif', 'nombre d’élèves à chaque niveau', empileH(groupes.map((g) => {
        const r = [0, 0, 0, 0]; eleves.forEach((e) => { r[rang(moyenne(actifs(g), notes, e.id))]++; });
        const t = opts.titreGroupe(g.nom);
        return { label: t.code.length > 22 ? t.code.slice(0, 21) + '…' : t.code, valeurs: r };
      }), SERIES)),
      carteGraph('Notes finales', 'nombre d’élèves par tranche de notes sur 20', colonnes(T.map(([a, b]) => {
        const n = finales.filter((x) => x !== null && x >= a && x < b).length;
        return { label: `${a}–${Math.floor(b)}`, valeur: n, couleur: b <= 10 ? 'var(--g-na)' : 'var(--g1)', info: `${n} élève(s) entre ${a} et ${Math.floor(b)}` };
      }))));
  }

  // note calculée d'un critère qui a des sous-critères (lecture seule)
  function celluleCalculee(k, e) {
    const v = notes.get(`${k.id}:${e.id}`) ?? '';
    return h('td', { class: 'note calculee', title: 'Moyenne des sous-critères (calculée)' }, h('span', { class: 'note-sel n' + (v === '' ? 'vide' : v === 'NE' ? 'ne' : Math.floor(Number(v))) }, libNote(v)));
  }
  function celluleNote(k, e, sc = null) {
    const cle = sc ? `s${sc.id}:${e.id}` : `${k.id}:${e.id}`, v = (sc ? notesSous.get(cle) : notes.get(cle)) || '';
    const classe = (x) => 'note-sel n' + (x === '' ? 'vide' : x === 'NE' ? 'ne' : Math.floor(Number(x))) + (/\.5$/.test(x) ? ' demi' : '');
    if (!v && !concerne(e, contrat.date_eval)) return h('td', { class: 'note hors', title: `${e.nom} ${e.prenom} est arrivé(e) dans la promotion après cette évaluation : non concerné(e)` }, 'n.c.');
    if (!modif || !k.actif) return h('td', { class: 'note' }, h('span', { class: classe(v) }, libNote(v)));
    const s = h('select', { class: classe(v), title: `${e.nom} ${e.prenom} · au clavier : 0 à 5, virgule = + 0,5 (ex. 2 puis , → 2,5), N = non évalué, Suppr = vider, Entrée = élève suivant`, 'data-cle': cle },
      ['', ...VALEURS_NOTE, 'NE'].map((o) => h('option', { value: o, selected: o === v }, libNote(o))),
      v ? h('option', { value: '__effacer' }, '✖ effacer') : null);
    // saisie au clavier : 0 à 5, virgule ou point (+ 0,5), N (non évalué), Suppr / Retour arrière (vider), Entrée (élève suivant), Maj+Entrée (précédent)
    s.addEventListener('keydown', (ev) => {
      const k2 = ev.key;
      const choisir = (val) => { ev.preventDefault(); if (s.value !== val) { s.value = val; s.dispatchEvent(new Event('change')); } };
      if (/^[0-5]$/.test(k2)) return choisir(k2);
      if (k2 === ',' || k2 === '.' || k2 === ';') { const n = Number(s.value); return choisir(s.value !== '' && s.value !== 'NE' && n < 5 ? String(Math.floor(n) + 0.5) : s.value); }
      if (k2 === 'n' || k2 === 'N') return choisir('NE');
      if (k2 === 'Delete' || k2 === 'Backspace') return choisir('');
      if (k2 === 'Enter') {
        ev.preventDefault();
        const toutes = [...zone.querySelectorAll('select[data-cle]')];
        const i = toutes.findIndex((x) => x.dataset.cle === cle);
        toutes[i + (ev.shiftKey ? -1 : 1)]?.focus();
      }
    });
    s.addEventListener('change', async () => {
      const nv = s.value === '__effacer' ? '' : s.value;
      try {
        if (sc) {
          if (nv === '') { if (v) await db.supprimer('notes_sous', sc.id, `eleve_id=eq.${e.id}&sous_critere_id`); }
          else await db.enregistrer('notes_sous', [{ sous_critere_id: sc.id, eleve_id: e.id, valeur: nv }], 'sous_critere_id,eleve_id');
          if (nv === '') notesSous.delete(cle); else notesSous.set(cle, nv);
          await relireNotes(k);   // la note du critère (moyenne) vient d'être recalculée
        } else {
          if (nv === '') { if (v) await db.supprimer('notes', k.id, `eleve_id=eq.${e.id}&critere_id`); }
          else await db.enregistrer('notes', [{ critere_id: k.id, eleve_id: e.id, valeur: nv }], 'critere_id,eleve_id');
          if (nv === '') notes.delete(cle); else notes.set(cle, nv);
        }
        const avaitFocus = document.activeElement === s;
        dessiner();
        if (avaitFocus) zone.querySelector(`select[data-cle="${cle}"]`)?.focus();   // la saisie au clavier continue
      } catch (x) { erreur(x); s.value = v; }
    });
    return h('td', { class: 'note' }, s);
  }

  // ------------------------------------------------------------------ remplir avec une IA : critères par rubrique et en-tête (aucune donnée d'élève)
  function configIA(groupes) {
    const ENTETE = [['forme', 'Forme'], ['lieu', 'Lieu'], ['organisation', 'Organisation'], ['duree', 'Durée']];
    const nom = libre ? `la fiche contrat ${type} hors séquence « ${contrat.titre || 'sans titre'} »` : type === 'sommatif' ? 'la fiche contrat sommatif de la séquence' : 'la fiche contrat formatif de la séance';
    const aNotes = (k) => [...notes.keys()].some((c) => c.startsWith(k.id + ':'));
    return {
      titre: libre ? `Contrat hors séquence · ${contrat.titre || ''}` : type === 'sommatif' ? 'Fiche contrat sommatif' : 'Fiche contrat formatif',
      demande: async () => `DOCUMENT À REMPLIR : ${nom}.
${typeof opts.contexteIA === 'function' ? await opts.contexteIA() : opts.contexteIA || ''}

En-tête actuel : ${ENTETE.map(([k, n]) => `${n} : ${contrat[k] || '(vide)'}`).join(' · ')}
Formes possibles : ${FORMES.join(', ')} · lieux : ${LIEUX.join(', ')} · organisations : ${ORGAS.join(', ')}.

RUBRIQUES DU CONTRAT (garde leur numéro) :
${groupes.length ? groupes.map((g, i) => { const t = opts.titreGroupe(g.nom); const ks = g.criteres.filter((k) => k.actif && k.texte.trim());
    return `Rubrique ${i + 1} · ${t.code}${t.libelle ? ' – ' + t.libelle : ''}\n  critères actuels : ${ks.length ? ks.map((k) => k.texte.replace(/\n/g, ' ')).join(' | ') : 'aucun'}`; }).join('\n') : '(aucune rubrique : ajoutez d’abord des compétences ou une rubrique au contrat)'}

TÂCHE : pour chaque rubrique, propose 2 à 5 critères d’évaluation observables et mesurables (ce qui est vérifié concrètement, avec le niveau d’exigence attendu), chacun avec un coefficient de 1 à 3 ; propose aussi la forme, le lieu, l’organisation et la durée de l’évaluation.`,
      format: `=== CONTRAT ===\nForme : …\nLieu : …\nOrganisation : …\nDurée : …\n=== RUBRIQUE ===\nNuméro : 1\nCritères :\n- … (coef 1)\n- … (coef 2)\n(un bloc === RUBRIQUE === par rubrique)\n=== FIN ===`,
      lire: (B) => {
        const items = [], data = { entete: {}, rubriques: [] };
        const c0 = B.find((b) => b.nom === 'CONTRAT');
        if (c0) {
          const c = champs(c0.corps, Object.fromEntries(ENTETE.map(([k, n]) => [k, [n]])));
          for (const [k, n] of ENTETE) if (c[k]) { data.entete[k] = c[k].split('\n')[0].trim(); items.push({ cle: 'e-' + k, titre: n, detail: data.entete[k] + (contrat[k] ? ` (actuel : ${contrat[k]})` : '') }); }
        }
        B.filter((b) => b.nom === 'RUBRIQUE').forEach((b, j) => {
          const c = champs(b.corps, { num: ['Numéro', 'Rubrique', 'N°'], crit: ['Critères', 'Critères d’évaluation', 'Critères d\'évaluation', 'Indicateurs'] });
          const n = parseInt(c.num, 10) || j + 1, g = groupes[n - 1];
          if (!g || !c.crit || g.criteres.some((x) => !x.libre)) return;   // rubrique du référentiel : critères imposés
          const ks = c.crit.split('\n').map((l) => l.replace(/^\s*(?:[-*•–]+|\d+[.)])\s*/, '').trim()).filter(Boolean).map((l) => {
            const m = l.match(/[\s(\[]*(?:coef(?:ficient)?\.?\s*:?\s*|×\s*|x\s*)(\d+(?:[.,]\d+)?)\s*[)\]]?\s*$/i);
            return { texte: (m ? l.slice(0, m.index) : l).replace(/[\s–-]+$/, '').trim(), coef: m ? Number(m[1].replace(',', '.')) : 1 };
          }).filter((k) => k.texte);
          if (!ks.length) return;
          const t = opts.titreGroupe(g.nom), i = data.rubriques.length;
          data.rubriques.push({ g, ks });
          items.push({ cle: 'r-' + i, titre: `Rubrique ${n} · ${resume(t.code, 70)} : ${ks.length} critère(s)`, detail: ks.map((k) => `${k.texte}${k.coef !== 1 ? ` (coef ${k.coef})` : ''}`).join(' · ') });
        });
        return { items, data };
      },
      appliquer: async (d, coches, remplacer) => {
        const patch = {};
        for (const [k] of ENTETE) if (coches.has('e-' + k) && aEcrire(contrat[k], d.entete[k], remplacer)) patch[k] = d.entete[k];
        if (Object.keys(patch).length) { await db.modifier('contrats', contrat.id, patch); Object.assign(contrat, patch); }
        let nk = 0;
        for (const [i, r] of d.rubriques.entries()) {
          if (!coches.has('r-' + i)) continue;
          if (r.g.criteres.some((x) => !x.libre)) continue;   // rubrique du référentiel : ses critères ne sont ni ajoutés ni réécrits (sous-critères à la main)
          // « Remplacer » : les critères de la rubrique sans note sont retirés (ceux du référentiel restent récupérables)
          // les critères libres restés vides sont toujours supprimés
          for (const k of r.g.criteres.filter((x) => x.actif && x.libre && !aNotes(x) && (remplacer || !x.texte.trim()))) {   // critères du référentiel : jamais réécrits
            if (k.libre) await db.supprimer('criteres', k.id); else await db.modifier('criteres', k.id, { actif: false });
          }
          let ordre = Math.max(0, ...r.g.criteres.map((k) => k.ordre));
          for (const k of r.ks) { await db.ajouter('criteres', { contrat_id: contrat.id, groupe: r.g.nom, groupe_ordre: r.g.ordre, ordre: ++ordre, texte: k.texte, coefficient: k.coef, libre: true }); nk++; }
        }
        criteres = await db.lire('criteres', `contrat_id=eq.${contrat.id}&order=groupe_ordre,ordre,id`);
        dessiner();
        return `Contrat rempli : ${nk} critère(s) ajouté(s)${Object.keys(patch).length ? `, ${Object.keys(patch).length} rubrique(s) d’en-tête` : ''}`;
      },
    };
  }

  async function retirer(k) {
    const n = eleves.filter((e) => notes.has(`${k.id}:${e.id}`)).length;
    if (!(await confirmer('Retirer le critère', `Retirer ce critère${n ? ` et ses ${n} note(s)` : ''} ?` + (k.libre ? '' : ' (Il pourra être remis : « voir les critères retirés ».)'), 'Retirer'))) return;
    try {
      if (k.libre) { await db.supprimer('criteres', k.id); criteres = criteres.filter((x) => x.id !== k.id); }
      else {
        await db.modifier('criteres', k.id, { actif: false }); k.actif = false;
        if (n) await db.supprimer('notes', k.id, 'critere_id');
        eleves.forEach((e) => notes.delete(`${k.id}:${e.id}`));
      }
      dessiner();
    } catch (e) { erreur(e); }
  }
  async function remettre(k) {
    try { await db.modifier('criteres', k.id, { actif: true }); k.actif = true; dessiner(); } catch (e) { erreur(e); }
  }
  async function actualiser() {
    try {
      await db.rpc('contrat_sommatif', { s: opts.id });
      criteres = await db.lire('criteres', `contrat_id=eq.${contrat.id}&order=groupe_ordre,ordre,id`);
      toast('Contrat à jour'); dessiner();
    } catch (e) { erreur(e); }
  }

  // effacer toutes les notes de la fiche (une seule action, annulable)
  async function effacerTout() {
    const n = notes.size + notesSous.size;
    if (!(await confirmer('Effacer toutes les notes', `Effacer les ${n} note(s) de cette fiche contrat, pour tous les élèves ? Les critères ne changent pas. Le bouton « ↶ Annuler » peut les remettre.`, 'Effacer'))) return;
    try {
      await db.rpc('effacer_notes_contrat', { c: contrat.id });
      notes.clear(); notesSous.clear(); toast('Notes effacées'); dessiner();
    } catch (e) { erreur(/effacer_notes_contrat/.test(e.message) ? new Error('Exécutez d’abord le script 60_contrats_effacer_regenerer.sql dans Supabase.') : e); }
  }
  // remettre les critères du référentiel retirés et recréer ceux qui ont été effacés
  async function regenerer() {
    if (!(await confirmer('Régénérer les critères du référentiel', 'Remettre tous les critères comme dans le référentiel ? Les critères retirés ou effacés sont remis, les textes d’origine rétablis, les critères ajoutés à la main dans ces rubriques supprimés (avec leurs notes), les rubriques qui ne correspondent plus à la séquence ou à la séance retirées. Les notes et sous-critères des autres critères restent. « ↶ Annuler » remet la fiche comme avant.', 'Régénérer'))) return;
    try {
      const n = await db.rpc('regenerer_criteres', { c: contrat.id });
      criteres = await db.lire('criteres', `contrat_id=eq.${contrat.id}&order=groupe_ordre,ordre,id`);
      toast(n ? 'Critères remis comme dans le référentiel' : 'Les critères sont déjà ceux du référentiel'); await chargerSous(); dessiner();
    } catch (e) { erreur(/regenerer_criteres/.test(e.message) ? new Error('Exécutez d’abord le script 60_contrats_effacer_regenerer.sql dans Supabase.') : e); }
  }
  // sous-critères
  async function ajouterSous(k) {
    try {
      const n = sousDe(k).length;
      const [sc] = await db.ajouter('sous_criteres', [{ critere_id: k.id, texte: '', ordre: n + 1 }]);
      sous.push(sc);
      if (!n && eleves.some((e) => notes.has(`${k.id}:${e.id}`))) toast('La note du critère sera désormais la moyenne de ses sous-critères');
      dessiner();
      setTimeout(() => [...zone.querySelectorAll('tr.sous-critere textarea')].pop()?.focus(), 50);
    } catch (e) { erreur(e); }
  }
  async function supprimerSous(sc, k) {
    const n = eleves.filter((e) => notesSous.has(`s${sc.id}:${e.id}`)).length;
    if (!(await confirmer('Supprimer le sous-critère', `Supprimer ce sous-critère${n ? ` et ses ${n} note(s)` : ''} ? La note du critère est recalculée avec les autres sous-critères.`, 'Supprimer'))) return;
    try {
      await db.supprimer('sous_criteres', sc.id);
      sous = sous.filter((x) => x.id !== sc.id); eleves.forEach((e) => notesSous.delete(`s${sc.id}:${e.id}`));
      await relireNotes(k); dessiner();
    } catch (e) { erreur(e); }
  }

  // contrat hors séquence : ajout de compétences du référentiel (toutes, transversales en tête) ou d'une rubrique libre
  async function ajouterCompetences() {
    const ref = await ctx.referentiel();
    const deja = new Set(criteres.map((k) => k.groupe));
    const choix = choixCompetences(ref, deja);
    const ok = await fenetre('Ajouter des compétences', h('div', { class: 'creation-libre' }, h('p', { class: 'aide' }, 'Toutes les compétences du référentiel, de C1 à C6.'), choix.el),
    [{ texte: 'Annuler', valeur: false }, { texte: '＋  Ajouter', classe: 'principal', valeur: true }], { large: true });
    if (!ok) return;
    const comps = choix.choisies();
    if (!comps.length) return;
    try {
      await db.rpc('ajouter_competences_contrat', { c: contrat.id, comps });
      criteres = await db.lire('criteres', `contrat_id=eq.${contrat.id}&order=groupe_ordre,ordre,id`);
      toast(`${comps.length} compétence(s) ajoutée(s)`); dessiner();
    } catch (e) { erreur(e); }
  }
  async function ajouterRubrique() {
    const nom = h('input', { class: 'champ', placeholder: 'ex. Travail en équipe, Communication orale…' });
    const r = await fenetre('Ajouter une rubrique libre', h('div', { class: 'formulaire' }, h('label', { class: 'large' }, 'Intitulé de la rubrique', nom)),
      [{ texte: 'Annuler', valeur: null }, { texte: '＋  Ajouter', classe: 'principal', action: () => { if (!nom.value.trim()) throw new Error('Saisissez un intitulé.'); return nom.value.trim(); } }]);
    if (!r) return;
    try {
      const go = Math.max(0, ...criteres.map((k) => k.groupe_ordre)) + 1;
      await db.ajouter('criteres', { contrat_id: contrat.id, groupe: r, groupe_ordre: go, ordre: 1, texte: '', libre: true });
      criteres = await db.lire('criteres', `contrat_id=eq.${contrat.id}&order=groupe_ordre,ordre,id`);
      dessiner();
    } catch (e) { erreur(e); }
  }

  dessiner();
  return { contrat, dateFr };
}


// choix de compétences dans tout le référentiel (C1 à C6), par famille, avec « tout cocher » par famille et en tout
export function choixCompetences(ref, deja = new Set()) {
  const cases = new Map();
  const familles = [...new Set(ref.competences.map((c) => c.famille))];
  const compte = h('b', {});
  const maj = () => { compte.textContent = `${[...cases.values()].filter((cb) => cb.checked).length} compétence(s) cochée(s)`; };
  const blocs = familles.map((f) => {
    const cs = ref.competences.filter((c) => c.famille === f);
    const tout = h('input', { type: 'checkbox', title: 'Tout cocher dans cette famille', onchange: (e) => { cs.forEach((c) => { const cb = cases.get(c.code); if (!cb.disabled) cb.checked = e.target.checked; }); maj(); } });
    return h('fieldset', { class: 'famille-comps' },
      h('legend', {}, h('label', {}, tout, h('b', {}, f), ' ', cs[0]?.famille_libelle || '')),
      cs.map((c) => {
        const cb = h('input', { type: 'checkbox', disabled: deja.has(c.code), onchange: maj }); cases.set(c.code, cb);
        return h('label', { class: 'choix-doc' + (deja.has(c.code) ? ' gris' : '') }, cb, h('b', {}, c.code), ' ', c.libelle, deja.has(c.code) ? ' (déjà dans le contrat)' : '');
      }));
  });
  maj();
  const tous = (v) => { cases.forEach((cb) => { if (!cb.disabled) cb.checked = v; }); maj(); };
  const el = h('div', { class: 'choix-comps' },
    h('div', { class: 'ligne-com' }, compte, h('span', {}, h('button', { class: 'lien petit', type: 'button', onclick: () => tous(false) }, 'tout décocher'))),
    h('div', { class: 'liste-comps' }, blocs));
  return { el, choisies: () => [...cases].filter(([, cb]) => cb.checked).map(([k]) => k) };
}
