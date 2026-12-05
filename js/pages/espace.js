// Mes ressources : moteur commun de « Ma bibliothèque » et de « Mes cours » (les deux espaces fonctionnent exactement de la même façon).
// Espace personnel de chaque enseignant : thèmes / dossiers et sous-dossiers (tuiles), fiches (couverture, sommaire avec les pages),
// recherche dans les sommaires, mode gestion, partage avec des collègues, PDF. Les fichiers restent sur le Nuage de l'enseignant.
// #/biblio (ou #/cours) : accueil · …/t-ID : un thème ou dossier · …/l-ID : une fiche · …/partages : partagés avec moi
import { db, fonctionServeur } from '../api.js';
import { h, vider, toast, erreur, confirmer, fenetre } from '../ui.js';
import { envoyerPDF } from './fiches.js';
import { nomFichier } from '../echange.js';
import { boutonIA, champs, codesDans, listeSavoirs, aEcrire, resume } from '../ia.js';
import {
  sansAccent, compareTitres, pluriel, chargerReglages, reglagesDe, adresseFichier, adresseDossier, accueilNuage, dialogueReglages,
  chargerCollegues, nomCollegue, lirePdf, ouvrirPdf, signetsPdf, textePages, sommaireDepuisTexte, imagePage, reduireImage,
  ignore, grainDeBois, couleurTranche, dialoguePartage, progression, nuageListe, nuageFichier, analyserLien, masqueeNuage, verifierPartagesNuage,
} from '../ressources.js';

// ------------------------------------------------------------------------------------------- types de documents (Mes cours)
export const GENRES = { cours: ['📘', 'Cours'], exercice: ['✏️', 'Exercice'], tdtp: ['🛠', 'TD / TP'], evaluation: ['📝', 'Évaluation'],
  corrige: ['✅', 'Corrigé'], ressource: ['🎬', 'Ressource'], autre: ['📄', 'Autre'] };
// le type d'un document (cours, évaluation…) n'est plus affiché nulle part : une seule icône pour tous les documents
export const ICONE_DOC = '📄';
export const iconeDoc = (r) => (r.type === 'dossier' ? '📁' : ICONE_DOC);
export function genreDepuisNom(nom) {
  const n = String(nom || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/corrig/.test(n)) return 'corrige';
  if (/^(td|tp|td[\s_-]*tp|travaux)/.test(n) || /\b(td|tp)\b/.test(n)) return 'tdtp';
  if (/evaluation|^eval|controle|\bds\b|examen|sujet/.test(n)) return 'evaluation';
  if (/exercice|^exo/.test(n)) return 'exercice';
  if (/ressource|video|documentation|annexe/.test(n)) return 'ressource';
  if (/^cours\b|^cours$/.test(n)) return 'cours';
  return null;
}

// ------------------------------------------------------------------------------------------- lecture d'un fichier Word (.docx)
// titres (styles Titre 1 / 2 / 3 ou niveaux hiérarchiques) → sommaire [{ t, p, n }] ; codes des savoirs du référentiel cités dans le texte
export async function lireWord(fichier, ref, { niveaux = 3, numeroter = true } = {}) {
  if (!/\.docx$/i.test(fichier.name)) throw new Error(`« ${fichier.name} » : seuls les fichiers Word récents (.docx) peuvent être lus.`);
  const P = await import('../pdf.js?v=20261113'); await P.chargerOutils();
  const zip = await window.JSZip.loadAsync(await fichier.arrayBuffer());
  const xml = async (chemin) => { const f = zip.file(chemin); return f ? new DOMParser().parseFromString(await f.async('string'), 'application/xml') : null; };
  const [doc, styles, core] = await Promise.all([xml('word/document.xml'), xml('word/styles.xml'), xml('docProps/core.xml')]);
  if (!doc) throw new Error(`« ${fichier.name} » n’est pas un document Word lisible.`);
  const val = (el, nom) => el?.getElementsByTagName(nom)[0]?.getAttribute('w:val');
  const S = new Map();
  for (const st of styles ? [...styles.getElementsByTagName('w:style')] : []) {
    S.set(st.getAttribute('w:styleId'), { nom: val(st, 'w:name') || '', base: val(st, 'w:basedOn'), lvl: val(st.getElementsByTagName('w:pPr')[0], 'w:outlineLvl') });
  }
  const niveauStyle = (id, n = 0) => {
    const s = S.get(id); if (!s || n > 10) return null;
    if (/^toc|^table des|^sommaire/i.test(s.nom)) return null;
    if (s.lvl != null) return Number(s.lvl);
    const m = s.nom.match(/^(?:heading|titre)\s*(\d)$/i); if (m) return Number(m[1]) - 1;
    return s.base ? niveauStyle(s.base, n + 1) : null;
  };
  const estTitreDoc = (id) => /^(title|titre)$/i.test(S.get(id)?.nom || '') || /^(Title|Titre)$/.test(id || '');
  let titre = '';
  const tout = [], sommaire = [], cpt = [0, 0, 0, 0, 0];
  for (const p of [...doc.getElementsByTagName('w:p')]) {
    const pPr = p.getElementsByTagName('w:pPr')[0];
    const id = val(pPr, 'w:pStyle');
    const texte = [...p.getElementsByTagName('*')].map((e) => (e.tagName === 'w:t' ? e.textContent : e.tagName === 'w:tab' ? ' ' : '')).join('').replace(/\s+/g, ' ').trim();
    if (!texte) continue;
    tout.push(texte);
    if (!titre && estTitreDoc(id)) { titre = texte; continue; }
    let n = val(pPr, 'w:outlineLvl'); n = n != null ? Number(n) : niveauStyle(id);
    if (n == null || n >= niveaux || n > 8) continue;
    let t = texte;
    if (numeroter && !/^\d+([.)]\d+)*[.)]?\s/.test(t)) {
      cpt[n]++; for (let k = n + 1; k < cpt.length; k++) cpt[k] = 0;
      t = cpt.slice(0, n + 1).map((x) => x || 1).join('.') + (n === 0 ? '. ' : ' ') + t;
    }
    sommaire.push({ t, p: null, n: Math.min(n, 4) });
  }
  if (!titre && core) titre = (core.getElementsByTagName('dc:title')[0]?.textContent || '').trim();
  if (!titre) titre = fichier.name.replace(/\.docx$/i, '').replace(/[_]+/g, ' ').trim();
  const texteComplet = ' ' + tout.join(' ') + ' ';
  const savoirs = ref.savoirs.map((s) => s.code).filter((c) => new RegExp(`[^\\w.-]${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(texteComplet));
  return { titre, sommaire, nb: sommaire.length, savoirs };
}

// ------------------------------------------------------------------------------------------- les deux espaces
export const ESPACES = {
  biblio: { cle: 'biblio', base: '#/biblio', titre: '📖  Ma bibliothèque', icone: '📖', lien: 'lien_bibliotheque', nomDossierNuage: 'Bibliothèque',
    theme: 'thème', themes: 'thèmes', Theme: 'Thème', fiche: 'ouvrage', fiches: 'ouvrages', Fiches: 'Ouvrages', ajouter: 'Ajouter des livres', iconeFiche: '📕',
    exempleTheme: 'Escaliers', exempleDossier: 'Livres/01 - Matériau bois', exempleChemin: 'Livres/01 - Matériau bois/Mon livre.pdf',
    recherche: 'Rechercher dans les titres, auteurs et sommaires : contreventement, lamellé-collé, DTU 31.2…', genres: false },
  cours: { cle: 'cours', base: '#/cours', titre: '🎓  Mes cours', icone: '🎓', lien: 'lien_cours', nomDossierNuage: 'Mes cours',
    theme: 'dossier', themes: 'dossiers', Theme: 'Dossier', fiche: 'document', fiches: 'documents', Fiches: 'Documents', ajouter: 'Ajouter des documents', iconeFiche: '📄',
    exempleTheme: 'S1 - Déroulement d’une affaire', exempleDossier: 'Organisation/S1 - Déroulement d’une affaire', exempleChemin: 'Organisation/S1 - Déroulement d’une affaire/A01 - L’entreprise.pdf',
    recherche: 'Rechercher dans les titres et sommaires : contreventement, métré, S11-1…', genres: true, eleves: true },
  divers: { cle: 'divers', base: '#/divers', titre: '🗂  Mes ressources diverses', icone: '🗂', lien: 'lien_divers', nomDossierNuage: 'Mes ressources diverses',
    theme: 'dossier', themes: 'dossiers', Theme: 'Dossier', fiche: 'document', fiches: 'documents', Fiches: 'Documents', ajouter: 'Ajouter des documents', iconeFiche: '📄',
    exempleTheme: 'Visites de chantier', exempleDossier: 'Organisation/Visites de chantier', exempleChemin: 'Organisation/Visites de chantier/Fiche visite.pdf',
    recherche: 'Rechercher dans les titres et sommaires : visite, vidéo, fiche technique, S11-1…', genres: true, eleves: true, script: '36_ressources_diverses.sql' },
};
// espace d'un document (Mes cours par défaut) : pour les liens vers sa fiche
export const baseEspace = (espace) => (ESPACES[espace] || ESPACES.cours).base;

const A_COMPLETER = { scan: 'PDF scanné', aucun: 'Sommaire introuvable', protege: 'PDF protégé', erreur: 'PDF illisible' };
const caches = {};           // par espace : { themes, livres, partages, t }
const recherches = {};       // par espace, gardée d'une page à l'autre
const synchroEnCours = new Set();   // espaces en cours de synchronisation automatique avec Nuage

async function charger(E, force) {
  const c = caches[E.cle];
  if (c && !force && Date.now() - c.t < 120000) return c;
  const [themes, livres, partages, publications, auto] = await Promise.all([db.lire('biblio_themes', `espace=eq.${E.cle}&order=ordre,id`), db.lire('biblio_livres', `espace=eq.${E.cle}&order=ordre,id`), db.lire('biblio_partages'),
    db.lire('publications_eleves').catch(() => null), E.genres ? db.rpc('cours_auto_miens').catch(() => []) : []]);
  await chargerReglages();
  // ressources plus partagées sur Nuage : masquées (gardées à part pour la mise à jour du dossier)
  const visibles = livres.filter((l) => !masqueeNuage(l)), masquees = livres.filter((l) => masqueeNuage(l));
  // dossiers qui ne contiennent plus que des ressources masquées (dans leurs sous-dossiers compris) : masqués aussi
  if (masquees.length) {
    const enfants = new Map(); for (const t of themes) { const k = t.parent_id ?? null; if (!enfants.has(k)) enfants.set(k, []); enfants.get(k).push(t); }
    const compte = (id) => { let v = visibles.filter((l) => l.theme_id === id).length, m = masquees.filter((l) => l.theme_id === id).length;
      for (const e of enfants.get(id) || []) { const [a, b] = compte(e.id); v += a; m += b; } return [v, m]; };
    for (const t of themes) { const [v, m] = compte(t.id); t.masque_nuage = v === 0 && m > 0; }
  }
  caches[E.cle] = { themes: new Map(themes.map((t) => [t.id, t])), livres: new Map(visibles.map((l) => [l.id, l])), masques: new Map(masquees.map((l) => [l.id, l])), partages, publications, auto: auto || [], t: Date.now() };
  return caches[E.cle];
}
export const oublierEspaces = () => { for (const k of Object.keys(caches)) delete caches[k]; };

export function pageEspace(E) {
  return async function (zone, arg, ctx) {
    if (!ctx.peutEcrire()) { vider(zone, h('header', { class: 'entete-page' }, h('h1', {}, E.titre)), h('p', { class: 'vide' }, 'Cet espace personnel est réservé aux enseignants.')); return; }
    const moi = ctx.profil.id;
    let C;
    try { [C] = await Promise.all([charger(E), chargerReglages(), chargerCollegues()]); }
    catch (e) {
      vider(zone, h('header', { class: 'entete-page' }, h('h1', {}, E.titre)), h('div', { class: 'erreur-page' }, h('h2', {}, 'Espace pas encore installé'),
        h('p', {}, ctx.estAdmin() ? (E.script ? `Exécutez le script « ${E.script} » dans Supabase (SQL Editor → New query → Run), puis rechargez la page.` : null) || 'Exécutez les scripts « 25_bibliotheque.sql » puis « 26_mes_cours.sql » dans Supabase (SQL Editor → New query → Run), puis rechargez la page.' : 'L’administrateur doit d’abord terminer l’installation de cet espace.'), h('p', { class: 'aide' }, e.message)));
      return;
    }
    await afficher(E, C, zone, arg, ctx, moi);
  };
}

async function afficher(E, C, zone, arg, ctx, moi) {
  const ref = await ctx.referentiel();
  const { themes: T, livres: L } = C;
  const CLE_GESTION = 'pilotage-scbh-' + E.cle + '-gestion';
  let gestion = (() => { try { return sessionStorage.getItem(CLE_GESTION) === '1'; } catch { return false; } })();
  let recherche = recherches[E.cle] || '';

  // ------------------------------------------------------------------ outils
  const aMoi = (x) => x.proprietaire === moi;
  // ordre alphabétique des dossiers et des fichiers (un dossier numéroté sur Nuage « 01 - … » garde son rang)
  const triDossiers = (a, b) => compareTitres(a.dossier ? String(a.dossier).split('/').pop() : a.nom, b.dossier ? String(b.dossier).split('/').pop() : b.nom) || compareTitres(a.nom, b.nom);
  const sousThemes = (id, proprio = null) => [...T.values()].filter((t) => (t.parent_id ?? null) === id && (proprio === null || t.proprietaire === proprio) && !t.masque_nuage).sort(triDossiers);
  const livresDe = (id, proprio) => [...L.values()].filter((x) => (x.theme_id ?? null) === id && (id !== null || x.proprietaire === proprio))
    .sort((a, b) => compareTitres(a.titre, b.titre));
  const descendants = (id) => { const o = []; const p = [id]; while (p.length) { const x = p.pop(); for (const t of sousThemes(x)) { o.push(t); p.push(t.id); } } return o; };
  const total = (id) => [id, ...descendants(id).map((t) => t.id)].reduce((s, x) => s + livresDe(x).length, 0);
  const chemin = (t) => { const l = []; let p = t; let n = 0; while (p && n++ < 50) { l.unshift(p); p = p.parent_id ? T.get(p.parent_id) : null; } return l; };
  const P = () => C.partages;
  const partagesDe = (cle, id) => P().filter((p) => p[cle] === id);
  const estPartage = (x, cle) => x.partage_tous || partagesDe(cle, x.id).length > 0;
  const urlLivre = (l, page) => {
    if (l.lien) return l.lien + (page ? '#page=' + page : '');
    const r = reglagesDe(l.proprietaire), u = adresseFichier(r[E.lien], l.chemin, r.format_liens);
    return u ? u + (page && r.format_liens !== 'telechargement' ? '#page=' + page : '') : '';
  };
  const urlTheme = (t) => adresseDossier(reglagesDe(t.proprietaire)[E.lien], t.dossier);
  const libSavoir = (c) => ref.sav[c]?.libelle || '';
  const memoGestion = (v) => { gestion = v; try { sessionStorage.setItem(CLE_GESTION, v ? '1' : '0'); } catch { /* sans stockage */ } };
  const recharger = () => ctx.recharger();
  const lienT = (t) => E.base + '/t-' + t.id, lienL = (l) => E.base + '/l-' + l.id;
  // publication pour les élèves : un document, ou un dossier entier (et tout ce qu'il contient) ; Mes cours : aussi
  // documents mobilisés dans le séquençage : visibles des élèves tout de suite (script 37)
  const avecEleves = !!E.eleves && Array.isArray(C.publications);   // la bibliothèque n'est jamais partagée avec les élèves
  const autoDe = (l) => (C.auto || []).filter((a) => a.livre_id === l.id);
  const libPromo = (id) => 'promotion ' + (ctx.promotions.find((p) => p.id === id)?.libelle || '');
  const quandAuto = (a) => (new Date(a.le) <= new Date() ? 'visible dès maintenant' : 'visible le ' + new Date(a.le).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }));
  const pubsDe = (cle, id) => (C.publications || []).filter((p) => p[cle] === id);
  const publieHerite = (l) => { let t = l.theme_id ? T.get(l.theme_id) : null, n = 0; while (t && n++ < 50) { if (pubsDe('theme_id', t.id).length) return t; t = t.parent_id ? T.get(t.parent_id) : null; } return null; };
  const estPublie = (cle, x) => pubsDe(cle, x.id).length > 0 || (cle === 'livre_id' && autoDe(x).some((a) => new Date(a.le) <= new Date())) || (cle === 'livre_id' ? !!publieHerite(x) : (() => { let t = x.parent_id ? T.get(x.parent_id) : null, n = 0; while (t && n++ < 50) { if (pubsDe('theme_id', t.id).length) return true; t = t.parent_id ? T.get(t.parent_id) : null; } return false; })());
  const partageActif = (x, cle) => estPartage(x, cle) || pubsDe(cle, x.id).some((p) => p.origine !== 'auto');
  const boutonEleves = (cle, x, classe) => (avecEleves && aMoi(x) ? h('button', { class: classe + (pubsDe(cle, x.id).length ? ' publie-actif' : ''), title: 'Rendre visible aux élèves dans leur espace', onclick: () => publierEleves(cle, x) },
    pubsDe(cle, x.id).length ? '👁 Visible des élèves' : '👁 Publier aux élèves') : null);

  // route (un numéro seul = une fiche : liens des séquençages)
  const [k, idTxt] = /^\d+$/.test(String(arg || '')) ? ['l', arg] : String(arg || '').split('-');
  const themeCourant = k === 't' ? T.get(Number(idTxt)) : null;
  const livreCourant = k === 'l' ? L.get(Number(idTxt)) : null;
  const vue = arg === 'partages' || (themeCourant && !aMoi(themeCourant)) || (livreCourant && !aMoi(livreCourant)) ? 'partages' : 'mes';
  const modif = vue === 'mes' && gestion;
  const enSommaire = arg === 'sommaire';   // sommaire automatique : tous les dossiers et documents en arborescence

  const mesLivres = [...L.values()].filter(aMoi), sesLivres = [...L.values()].filter((l) => !aMoi(l));
  const mesFiches = () => [...L.values()].filter(aMoi);     // liste à jour (après des créations sur la même page)
  const mesFichesTout = () => [...L.values(), ...(C.masques?.values() || [])].filter(aMoi);   // avec les fiches masquées (plus sur Nuage)
  const reglage = reglagesDe(moi);

  // ------------------------------------------------------------------ squelette
  const contenu = h('div', { class: 'contenu-biblio' });
  const bandeauNuage = h('div', { class: 'bandeau-nuage-zone' });
  const champ = h('input', { class: 'recherche-biblio', type: 'search', value: recherche, placeholder: E.recherche, 'aria-label': 'Rechercher',
    oninput: () => { recherche = recherches[E.cle] = champ.value; dessiner(); } });
  vider(zone,
    h('header', { class: 'entete-biblio', style: { '--fond-biblio': grainDeBois('entete-' + E.cle + '-' + moi) + ' center/cover' } },
      h('div', { class: 'tete-biblio' },
        h('div', {}, h('h1', {}, E.titre),
          h('p', { class: 'sous-titre' }, `${pluriel(mesLivres.length, E.fiche, E.fiches)} · ${pluriel([...T.values()].filter((t) => aMoi(t) && !t.masque_nuage).length, E.theme, E.themes)}${sesLivres.length ? ` · ${sesLivres.length} partagé(s) avec moi` : ''} · fichiers sur votre Nuage`)),
        h('div', { class: 'actions-page' },
          h('button', { class: 'btn principal', onclick: () => ajouterLivres(themeCourant && aMoi(themeCourant) ? themeCourant.id : null) }, '＋  ' + E.ajouter),
          h('button', { class: 'btn', title: `Relire votre dossier « ${E.nomDossierNuage} » sur Nuage : nouveaux fichiers, fichiers déplacés, dossiers et fichiers disparus`, onclick: () => mettreAJour() }, '↻  Mettre à jour depuis mon dossier'),
          h('button', { class: 'btn', onclick: () => partagerLot() }, '👥  Partager'),
          avecEleves ? h('button', { class: 'btn', title: 'Cocher sur le site les documents et dossiers visibles des élèves d’une promotion', onclick: () => choisirPourEleves() }, '👁  Choisir pour les élèves') : null,
          h('button', { class: 'btn', onclick: () => dialoguePDF() }, '⬇  PDF / Imprimer'),
          h('button', { class: 'btn', onclick: () => reglagesPuisMaj() }, '⚙  Réglages Nuage'),
          h('button', { class: 'btn' + (gestion ? ' actif-gestion' : ''), title: `Créer, renommer, ranger les ${E.themes} ; modifier ou supprimer les fiches`, onclick: () => { memoGestion(!gestion); recharger(); } }, gestion ? '✔  Terminer la gestion' : '✎  Gérer'))),
      h('div', { class: 'zone-recherche-biblio' }, champ, recherche ? h('button', { class: 'effacer-recherche', type: 'button', title: 'Effacer', onclick: () => { recherche = recherches[E.cle] = ''; champ.value = ''; dessiner(); champ.focus(); } }, '×') : null)),
    h('nav', { class: 'onglets onglets-cours' },
      h('a', { href: E.base, class: vue === 'mes' && !enSommaire ? 'actif' : '' }, `${E.icone} ${E.titre.replace(/^\S+\s+/, '')} (${mesLivres.length})`),
      h('a', { href: E.base + '/sommaire', class: enSommaire ? 'actif' : '', title: 'Tous les dossiers et documents, en arborescence' }, '🌳 Sommaire'),
      h('a', { href: E.base + '/partages', class: vue === 'partages' ? 'actif' : '' }, `👥 Partagés avec moi (${sesLivres.length})`)),
    !reglage[E.lien] && vue === 'mes' ? h('div', { class: 'avertissement' }, `🔗  Pour ouvrir vos fichiers depuis le site, collez le lien de partage de votre dossier « ${E.nomDossierNuage} » dans `,
      h('button', { class: 'lien', type: 'button', onclick: () => reglagesPuisMaj() }, '⚙ Réglages Nuage'), '.') : null,
    bandeauNuage, contenu);

  // ------------------------------------------------------------------ rendu
  function dessiner() {
    if (recherche.trim()) return vider(contenu, resultats());
    if (livreCourant) return vider(contenu, ficheLivre(livreCourant));
    if (enSommaire) return vider(contenu, pageSommaire());
    if (themeCourant) return vider(contenu, pageTheme(themeCourant));
    vider(contenu, vue === 'mes' ? accueil() : accueilPartages());
  }
  function ariane(t, dernierLien = false) {
    const l = t ? chemin(t) : [];
    return h('nav', { class: 'ariane-biblio' }, h('a', { href: vue === 'mes' ? E.base : E.base + '/partages' }, vue === 'mes' ? 'Accueil' : 'Partagés avec moi'),
      l.map((x, i) => [' › ', i === l.length - 1 && !dernierLien ? h('b', {}, x.nom) : h('a', { href: lienT(x) }, x.nom)]));
  }
  function tuile(t) {
    const n = total(t.id), ns = sousThemes(t.id).length;
    const el = h('a', { class: 'tuile-biblio', href: lienT(t), style: { backgroundImage: t.image ? `url("${t.image}")` : grainDeBois(chemin(t).map((x) => x.nom).join('/')) }, 'data-id': t.id },
      h('div', { class: 'etiquette-tuile' }, h('div', { class: 'nom' }, t.nom),
        h('div', { class: 'compte' }, [ns ? pluriel(ns, 'sous-' + E.theme, 'sous-' + E.themes) : '', pluriel(n, E.fiche, E.fiches)].filter(Boolean).join(' · '),
          aMoi(t) && estPartage(t, 'theme_id') ? ' · 👥' : '')),
      modif ? h('div', { class: 'outils-tuile' },
        h('button', { type: 'button', title: `Modifier le ${E.theme}`, onclick: (e) => { e.preventDefault(); modifierTheme(t); } }, '✎'),
        h('button', { type: 'button', title: `Partager le ${E.theme}`, onclick: (e) => { e.preventDefault(); partagerUn('theme_id', t); } }, '👥'),
        h('button', { type: 'button', title: `Supprimer le ${E.theme}`, onclick: (e) => { e.preventDefault(); supprimerTheme(t); } }, '✖')) : null);
    if (modif) glisserTuile(el, t);
    deposerDansDossier(el, t);
    return el;
  }
  function tuiles(liste, parent) {
    return h('div', { class: 'tuiles-biblio' }, liste.map(tuile),
      modif ? h('button', { class: 'tuile-biblio nouvelle', type: 'button', onclick: () => nouveauTheme(parent) }, h('span', { class: 'plus' }, '＋'), h('span', {}, parent ? `Nouveau sous-${E.theme}` : `Nouveau ${E.theme}`)) : null);
  }
  function accueil() {
    const racines = sousThemes(null, moi), nonClasses = livresDe(null, moi);
    if (!racines.length && !nonClasses.length) return h('div', { class: 'carte-detail accueil-cours' },
      h('h2', {}, `${E.icone} Votre espace « ${E.titre.replace(/^\S+\s+/, '')} » est vide`),
      h('ul', { class: 'conseils-cours' },
        h('li', {}, h('b', {}, 'Depuis Nuage : '), `rangez vos fichiers sur Nuage dans un dossier « ${E.nomDossierNuage} » avec un sous-dossier par ${E.theme}, puis « ↻ Mettre à jour depuis mon dossier » : le site lit votre dossier sur Nuage et crée les ${E.themes} et les fiches.`),
        h('li', {}, h('b', {}, 'Ou à la main : '), `« ✎ Gérer » → « ＋ Nouveau ${E.theme} », puis « ＋ ${E.ajouter} ».`)));
    return h('div', {}, modif ? h('p', { class: 'aide' }, `Mode gestion : glissez une tuile pour changer sa place ; ✎ modifie un ${E.theme} (nom, dossier Nuage, image).`) : null,
      tuiles(racines, null),
      nonClasses.length ? h('section', {}, h('h2', { class: 'titre-section' }, 'Non classés'), listeLivres(nonClasses)) : null);
  }
  function accueilPartages() {
    const autres = [...new Set([...T.values(), ...L.values()].filter((x) => !aMoi(x)).map((x) => x.proprietaire))];
    if (!autres.length) return h('p', { class: 'vide' }, `Aucun ${E.fiche} n’est encore partagé avec vous.`);
    return autres.map((u) => {
      const th = [...T.values()].filter((t) => t.proprietaire === u && (!t.parent_id || !T.has(t.parent_id))).sort(triDossiers);
      const li = [...L.values()].filter((l) => l.proprietaire === u && (!l.theme_id || !T.has(l.theme_id)));
      return h('section', { class: 'groupe-proprio-biblio' }, h('h2', { class: 'titre-section' }, '👤 ', nomCollegue(u)), th.length ? tuiles(th, null) : null, li.length ? listeLivres(li) : null);
    });
  }
  // ------------------------------------------------------------------ sommaire automatique (arborescence complète)
  function pageSommaire() {
    const filtre = h('input', { class: 'champ filtre-sommaire', type: 'search', placeholder: `Filtrer le sommaire (nom de ${E.theme} ou de ${E.fiche})…`, 'aria-label': 'Filtrer le sommaire' });
    const zoneA = h('div', { class: 'sommaire-espace' });
    const ligneDoc = (l) => {
      const u = urlLivre(l);
      return h('li', { class: 'som-doc', 'data-texte': sansAccent(l.titre || '') },
        h('span', { class: 'ico' }, E.iconeFiche), h('a', { href: lienL(l) }, l.titre || 'Sans titre'),
        avecEleves && aMoi(l) && estPublie('livre_id', l) ? h('span', { class: 'publie-eleves' }, '👁 élèves') : null,
        u ? h('a', { class: 'ouvrir-som', href: u, target: '_blank', rel: 'noopener', title: 'Ouvrir le fichier', onclick: (ev) => ouvrirFichier(ev, l, null, u) }, 'Ouvrir ↗') : null);
    };
    const noeud = (t, prof) => {
      const n = total(t.id);
      return h('li', { class: 'som-dossier', 'data-texte': sansAccent(t.nom || '') },
        h('details', { open: prof < 1 },
          h('summary', {}, h('span', { class: 'ico' }, '📁'), h('a', { href: lienT(t), onclick: (e) => e.stopPropagation() }, t.nom), h('span', { class: 'nb' }, pluriel(n, E.fiche, E.fiches))),
          h('ul', {}, sousThemes(t.id).map((x) => noeud(x, prof + 1)), livresDe(t.id).map(ligneDoc))));
    };
    const arbre = (racines, libres) => h('ul', { class: 'arbre-sommaire' }, racines.map((t) => noeud(t, 0)),
      libres.length ? h('li', { class: 'som-dossier' }, h('details', { open: true }, h('summary', {}, h('span', { class: 'ico' }, '📂'), h('b', {}, 'Non classés'), h('span', { class: 'nb' }, pluriel(libres.length, E.fiche, E.fiches))),
        h('ul', {}, libres.map(ligneDoc)))) : null);
    const autres = [...new Set([...T.values(), ...L.values()].filter((x) => !aMoi(x)).map((x) => x.proprietaire))];
    const sections = [
      h('section', { class: 'bloc-sommaire' }, h('h2', { class: 'titre-section' }, `${E.icone} ${E.titre.replace(/^\S+\s+/, '')} · ${pluriel(mesLivres.length, E.fiche, E.fiches)}`),
        mesLivres.length || sousThemes(null, moi).length ? arbre(sousThemes(null, moi), livresDe(null, moi)) : h('p', { class: 'vide' }, `Aucun ${E.fiche} pour l’instant.`)),
      ...autres.map((u) => {
        const th = [...T.values()].filter((t) => t.proprietaire === u && (!t.parent_id || !T.has(t.parent_id))).sort(triDossiers);
        const li = [...L.values()].filter((l) => l.proprietaire === u && (!l.theme_id || !T.has(l.theme_id)));
        return h('section', { class: 'bloc-sommaire' }, h('h2', { class: 'titre-section' }, `👥 Partagé par ${nomCollegue(u)}`), arbre(th, li));
      })];
    vider(zoneA, sections);
    const appliquer = () => {
      const q = sansAccent(filtre.value.trim());
      zoneA.querySelectorAll('li').forEach((li) => { li.hidden = false; });
      if (!q) { zoneA.querySelectorAll('details').forEach((d) => { d.open = d.dataset.ouvert === '1'; }); return; }
      // un élément reste visible s'il correspond, ou si un de ses descendants correspond (ou un de ses parents)
      const correspond = (li) => (li.dataset.texte || '').includes(q);
      const visible = (li) => correspond(li) || [...li.querySelectorAll('li')].some(correspond) || (() => { let p = li.parentElement?.closest('li'); while (p) { if (correspond(p)) return true; p = p.parentElement?.closest('li'); } return false; })();
      zoneA.querySelectorAll('li').forEach((li) => { li.hidden = !visible(li); });
      zoneA.querySelectorAll('details').forEach((d) => { d.open = [...d.querySelectorAll('li')].some((x) => !x.hidden && correspond(x)); });
    };
    zoneA.querySelectorAll('details').forEach((d) => { d.dataset.ouvert = d.open ? '1' : '0'; });
    filtre.addEventListener('input', appliquer);
    const tout = (o) => zoneA.querySelectorAll('details').forEach((d) => { d.open = o; });
    return h('div', { class: 'page-sommaire' },
      h('div', { class: 'outils-sommaire' }, filtre,
        h('button', { class: 'btn petit', type: 'button', onclick: () => tout(true) }, '▾ Tout déplier'),
        h('button', { class: 'btn petit', type: 'button', onclick: () => tout(false) }, '▸ Tout replier'),
        h('button', { class: 'btn petit', type: 'button', onclick: () => dialoguePDF() }, '⬇ PDF / Imprimer')),
      h('p', { class: 'aide' }, `Sommaire mis à jour automatiquement : tous vos ${E.themes} et ${E.fiches}${autres.length ? ', puis ceux que vos collègues partagent avec vous' : ''}. Cliquez un nom pour ouvrir sa fiche, « Ouvrir ↗ » pour ouvrir le fichier.`),
      zoneA);
  }
  function pageTheme(t) {
    const st = sousThemes(t.id), li = livresDe(t.id);
    return h('div', {},
      h('div', { class: 'tete-theme' }, ariane(t),
        h('div', { class: 'boutons-detail' },
          urlTheme(t) ? h('a', { class: 'btn petit', href: urlTheme(t), target: '_blank', rel: 'noopener', title: 'Ouvrir ce dossier dans Nuage' }, '📂 Dossier sur Nuage') : null,
          modif ? h('button', { class: 'btn petit', onclick: () => modifierTheme(t) }, `✎ Modifier le ${E.theme}`) : null,
          vue === 'mes' ? h('button', { class: 'btn petit' + (partageActif(t, 'theme_id') ? ' partage-actif' : ''), onclick: () => partagerUn('theme_id', t) }, partageActif(t, 'theme_id') ? '👥 Partagé' : '👥 Partager') : null,
          vue === 'mes' ? boutonEleves('theme_id', t, 'btn petit') : null,
          h('button', { class: 'btn petit', onclick: () => dialoguePDF(t) }, '⬇ PDF'),
          vue === 'partages' ? h('span', { class: 'info-partage' }, '👤 Partagé par ' + nomCollegue(t.proprietaire)) : null)),
      st.length || modif ? tuiles(st, t.id) : null,
      li.length ? h('section', {}, st.length ? h('h2', { class: 'titre-section' }, `${E.Fiches} de ce ${E.theme}`) : null, listeLivres(li))
        : !st.length ? h('p', { class: 'vide' }, `Aucun ${E.fiche} dans ce ${E.theme}.`) : null);
  }

  // ------------------------------------------------------------------ fiches
  const couverture = (l, classe = 'couv-mini') => (l.vignette ? h('img', { class: classe, src: l.vignette, alt: '', loading: 'lazy' })
    : h('div', { class: 'tranche ' + classe, style: { '--couleur': couleurTranche(l.titre) } }, (l.titre || '?').charAt(0).toUpperCase()));
  const details = (l, sur = (x) => x) => [l.auteur, l.editeur, l.annee].filter(Boolean).map((x) => sur(x));
  // ouvrir sans télécharger : le fichier passe par le relais et s'affiche dans un nouvel onglet (PDF à la bonne page, images, vidéos, textes)
  const AFFICHABLES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', txt: 'text/plain;charset=utf-8' };
  const typeAffichable = (l) => !l.lien && l.chemin && AFFICHABLES[(l.chemin.split('.').pop() || '').toLowerCase()];
  // Word, Excel, PowerPoint… : ouverts dans Nuage, avec son éditeur en ligne
  const BUREAUTIQUE = /\.(docx?|dotx|odt|rtf|xlsx?|xlsm|ods|csv|pptx?|ppsx|odp|odg)$/i;
  async function ouvrirDansNuage(l, lienN) {
    const w = window.open('', '_blank');
    if (w) { try { w.document.title = l.titre || 'Ouverture…'; w.document.body.innerHTML = '<p style="font:16px system-ui;margin:40px;color:#555">Ouverture de « ' + String(l.titre || '').replace(/[<&]/g, '') + ' » dans Nuage…</p>'; } catch { /* onglet protégé */ } }
    const p = analyserLien(lienN), dossier = '/' + l.chemin.split('/').slice(0, -1).join('/');
    let id = '';
    try { id = (await fonctionServeur('nuage', { action: 'info', lien: lienN, chemin: l.chemin })).id || ''; } catch { /* relais ancien ou indisponible : le dossier s'ouvre */ }
    const u = `${p.origine}/index.php/s/${p.jeton}?path=${encodeURIComponent(dossier)}&dir=${encodeURIComponent(dossier)}` + (id ? `&fileid=${id}&openfile=true` : '');
    if (w) w.location.href = u; else location.href = u;
  }
  async function ouvrirFichier(ev, l, page, adresse) {
    const type = typeAffichable(l), lienN = reglagesDe(l.proprietaire)[E.lien];
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button === 1 || !analyserLien(lienN)) return;   // lien habituel
    if (!l.lien && l.chemin && BUREAUTIQUE.test(l.chemin)) { ev.preventDefault(); return ouvrirDansNuage(l, lienN); }
    if (!type) return;
    ev.preventDefault();
    const w = window.open('', '_blank');
    if (w) { try { w.document.title = l.titre || 'Ouverture…'; w.document.body.innerHTML = '<p style="font:16px system-ui;margin:40px;color:#555">Ouverture de « ' + String(l.titre || '').replace(/[<&]/g, '') + ' »…</p>'; } catch { /* onglet protégé */ } }
    try {
      const f = await nuageFichier(lienN, l.chemin);
      const url = URL.createObjectURL(new Blob([f], { type }));
      setTimeout(() => URL.revokeObjectURL(url), 30 * 60 * 1000);
      if (w) w.location.href = url + (page && type === 'application/pdf' ? '#page=' + page : ''); else location.href = url;
    } catch (e) {
      if (w) w.location.href = adresse; else erreur(e);    // relais indisponible : téléchargement habituel
    }
  }
  const boutonOuvrir = (l, classe = 'btn petit principal') => { const u = urlLivre(l); return u ? h('a', { class: classe, href: u, target: '_blank', rel: 'noopener', onclick: (ev) => ouvrirFichier(ev, l, null, u) }, 'Ouvrir') : h('span', { class: classe + ' desactive', title: `Renseignez le lien de partage de votre dossier « ${E.nomDossierNuage} » dans ⚙ Réglages Nuage` }, 'Ouvrir'); };
  function carteLivre(l, { lignes = null, termes = [] } = {}) {
    const sur = (x) => surligner(String(x), termes);
    const t = l.theme_id ? T.get(l.theme_id) : null;
    const meta = [];
    if (lignes || recherche) meta.push(t ? h('span', { class: 'chemin' }, chemin(t).flatMap((x, i) => [i ? ' › ' : '', h('a', { href: lienT(x) }, x.nom)])) : 'Non classé');
    if (l.pages) meta.push(pluriel(l.pages, 'page', 'pages'));
    if (l.sommaire?.length && !A_COMPLETER[l.source]) meta.push(pluriel(l.sommaire.length, 'entrée au sommaire', 'entrées au sommaire'));
    if (A_COMPLETER[l.source]) meta.push(h('span', { class: 'pastille-a-completer' }, A_COMPLETER[l.source] + (modif ? ' : à compléter' : '')));
    if (aMoi(l) && estPartage(l, 'livre_id')) meta.push('👥 partagé');
    if (avecEleves && aMoi(l) && estPublie('livre_id', l)) meta.push(h('span', { class: 'publie-eleves' }, '👁 élèves'));
    if (!aMoi(l)) meta.push('👤 ' + nomCollegue(l.proprietaire));
    let corps = null;
    if (lignes?.length) {
      const visibles = lignes.slice(0, 15), reste = lignes.length - visibles.length;
      const ol = h('ol', { class: 'sommaire-biblio' }, visibles.map((e) => ligneSommaire(l, e, termes)));
      corps = h('div', { class: 'extraits-biblio' }, ol, reste > 0 ? h('button', { class: 'lien petit', type: 'button', onclick: (ev) => { vider(ol, lignes.map((e) => ligneSommaire(l, e, termes))); ev.target.remove(); } }, `Voir ${pluriel(reste, 'autre passage', 'autres passages')}`) : null);
    }
    return h('article', { class: 'livre-biblio' },
      h('div', { class: 'livre-tete' },
        h('a', { class: 'lien-couv', href: lienL(l), tabindex: -1 }, couverture(l)),
        h('div', { class: 'livre-infos' },
          h('div', { class: 'livre-titre' }, h('a', { href: lienL(l) }, sur(l.titre || 'Sans titre'))),
          details(l).length ? h('div', { class: 'livre-details' }, details(l, sur).flatMap((x, i) => [i ? ' · ' : '', x])) : null,
          h('div', { class: 'livre-meta' }, meta.flatMap((x, i) => [i ? ' · ' : '', x]))),
        h('div', { class: 'actions-livre' },
          modif && aMoi(l) ? [h('button', { class: 'btn petit', onclick: () => modifierLivre(l) }, '✎ Modifier'), h('button', { class: 'btn petit danger', onclick: () => supprimerLivre(l) }, '✖')] : null,
          h('a', { class: 'btn petit', href: lienL(l) }, '☰ Sommaire'), boutonOuvrir(l))),
      corps);
  }
  const listeLivres = (liste, opts) => h('div', { class: 'livres-biblio' }, liste.map((l) => { const c = carteLivre(l, opts); if (!opts && !recherche.trim()) glisserLivre(c, l); return c; }));
  function ligneSommaire(l, e, termes = []) {
    const u = urlLivre(l, e.p);
    const corps = [h('span', {}, surligner(e.t, termes)), e.p ? h('span', { class: 'pg' }, 'p. ' + e.p) : null];
    return h('li', { class: 'niv-som' + (e.n || 0) }, u ? h('a', { href: u, target: '_blank', rel: 'noopener', title: e.p ? `Ouvrir le PDF à la page ${e.p}` : 'Ouvrir le fichier', onclick: (ev) => ouvrirFichier(ev, l, e.p, u) }, corps) : h('span', { class: 'sans-lien' }, corps));
  }
  function ficheLivre(l) {
    const t = l.theme_id ? T.get(l.theme_id) : null;
    const infos = [['Auteur', l.auteur], ['Éditeur', l.editeur], ['Année', l.annee], ['ISBN', l.isbn], ['Pages', l.pages || ''],
      [E.Theme, t ? chemin(t).map((x) => x.nom).join(' › ') : 'Non classé'], ['Fichier sur Nuage', l.chemin || (l.lien ? 'lien direct' : '—')]].filter(([a, v]) => a && v !== '' && v != null);
    const sav = l.savoirs || [];
    return h('div', { class: 'fiche-livre' },
      ariane(t, true),
      h('div', { class: 'grille-fiche-livre' },
        h('div', { class: 'col-couv' }, couverture(l, 'couv-grande'),
          h('div', { class: 'boutons-fiche' }, boutonOuvrir(l, 'btn principal'),
            aMoi(l) ? h('button', { class: 'btn' + (partageActif(l, 'livre_id') ? ' partage-actif' : ''), onclick: () => partagerUn('livre_id', l) }, partageActif(l, 'livre_id') ? '👥 Partagé' : '👥 Partager') : null,
            boutonEleves('livre_id', l, 'btn'),
            aMoi(l) && autoDe(l).length ? h('p', { class: 'info-partage petit' }, '📌 Visible des élèves car mobilisé dans le séquençage : ',
              autoDe(l).map((a, i) => [i ? ' ; ' : '', h('b', {}, libPromo(a.promotion_id)), ' ' + quandAuto(a)])) : null,
            E.genres && aMoi(l) ? h('a', { class: 'btn', href: '#/qcm/l-' + l.id, title: 'Préparer un QCM à partir de ce document (avec une IA)' }, '📝 Créer un QCM') : null,
            aMoi(l) ? h('button', { class: 'btn', onclick: () => modifierLivre(l) }, '✎ Modifier') : null,
            h('button', { class: 'btn', onclick: () => envoyerPDF(documentPDF([l], { sommaire: true, savoirs: true, liens: true }, l.titre), 'pdf') }, '⬇ PDF'),
            !aMoi(l) ? h('button', { class: 'btn', onclick: () => copierLivre(l) }, '⧉ Copier dans mon espace') : null,
            aMoi(l) ? h('button', { class: 'btn danger', onclick: () => supprimerLivre(l) }, '✖ Supprimer la fiche') : null),
          aMoi(l) && avecEleves && estPublie('livre_id', l) ? blocConsultations(l) : null),
        h('div', { class: 'col-infos' },
          h('h2', { class: 'titre-livre' }, l.titre || 'Sans titre'),
          !aMoi(l) ? h('p', { class: 'info-partage' }, `👤 Partagé par ${nomCollegue(l.proprietaire)} · consultation seule`) : null,
          h('dl', { class: 'infos-livre' }, infos.flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, String(b))])),
          sav.length || aMoi(l) ? h('div', { class: 'savoirs-cours' }, h('h3', {}, 'Savoirs associés'),
            sav.length ? sav.map((c) => h('div', { class: 'code' }, h('b', {}, c), h('span', {}, libSavoir(c)))) : h('p', { class: 'vide-sommaire' }, 'Aucun savoir associé.'),
            aMoi(l) ? h('button', { class: 'lien petit', type: 'button', onclick: () => choisirSavoirs(l) }, sav.length ? '✎ modifier' : '＋ choisir dans le référentiel') : null) : null,
          l.notes ? h('div', { class: 'notes-livre' }, h('h3', {}, 'Notes'), h('p', { class: 'pre' }, l.notes)) : null,
          h('div', { class: 'entete-bloc' }, h('h3', {}, 'Sommaire'),
            aMoi(l) && E.genres ? h('div', { class: 'boutons-detail' }, boutonIA(() => configIA(l), 'btn petit')) : null),
          A_COMPLETER[l.source] && !l.sommaire?.length ? h('p', { class: 'note' }, `${A_COMPLETER[l.source]} : aucun sommaire pour l’instant.`, aMoi(l) ? [' ', h('button', { class: 'lien petit', type: 'button', onclick: () => modifierLivre(l, 'sommaire') }, 'Compléter le sommaire')] : null) : null,
          !A_COMPLETER[l.source] && !l.sommaire?.length ? h('p', { class: 'vide-sommaire' }, 'Sommaire non renseigné.', aMoi(l) ? [' ', h('button', { class: 'lien petit', type: 'button', onclick: () => modifierLivre(l, 'sommaire') }, 'Le saisir')] : null) : null,
          l.source === 'page' ? h('p', { class: 'note' }, 'Sommaire lu dans le texte du fichier.') : null,
          l.sommaire?.length ? h('ol', { class: 'sommaire-biblio complet' }, l.sommaire.map((e) => ligneSommaire(l, e))) : null)));
  }

  // qui, parmi les élèves des promotions qui voient ce cours, l'a ouvert (consultations enregistrées par l'espace élèves)
  function blocConsultations(l) {
    const el = h('section', { class: 'consultations-cours' }, h('h3', {}, '👁 Consultations des élèves'), h('p', { class: 'aide petit' }, 'Chargement…'));
    (async () => {
      try {
        const promos = new Set(pubsDe('livre_id', l.id).map((p) => p.promotion_id));
        const ht = publieHerite(l); if (ht) pubsDe('theme_id', ht.id).forEach((p) => promos.add(p.promotion_id));
        autoDe(l).filter((a) => new Date(a.le) <= new Date()).forEach((a) => promos.add(a.promotion_id));
        if (!promos.size) { vider(el, h('h3', {}, '👁 Consultations des élèves'), h('p', { class: 'aide petit' }, 'Pas encore visible des élèves.')); return; }
        const [eleves, vues] = await Promise.all([db.lire('eleves', `promotion_id=in.(${[...promos].join(',')})&select=id,nom,prenom,promotion_id,arret&order=nom,prenom`),
          db.lire('consultations_eleves', `livre_id=eq.${l.id}&quoi=eq.document&select=eleve_id,quand&order=quand.desc`)]);
        const derniere = new Map(), nb = new Map();
        for (const v of vues) { if (!derniere.has(v.eleve_id)) derniere.set(v.eleve_id, v.quand); nb.set(v.eleve_id, (nb.get(v.eleve_id) || 0) + 1); }
        const nom = (e) => `${e.nom} ${e.prenom}`;
        vider(el, h('h3', {}, '👁 Consultations des élèves'), [...promos].map((pid) => {
          const L = eleves.filter((e) => e.promotion_id === pid && !e.arret), ouverts = L.filter((e) => derniere.has(e.id)), pas = L.filter((e) => !derniere.has(e.id));
          return h('details', { class: 'consult-promo' },
            h('summary', {}, h('b', {}, libPromo(pid)), ` : ${ouverts.length} / ${L.length} élève(s) l’ont ouvert`,
              h('span', { class: 'jauge-consult' }, h('i', { style: { width: (L.length ? Math.round((ouverts.length / L.length) * 100) : 0) + '%' } }))),
            h('div', { class: 'listes-consult' },
              h('div', {}, h('h4', {}, `Ouvert (${ouverts.length})`), ouverts.length ? h('ul', {}, ouverts.map((e) => h('li', {}, nom(e), h('small', { class: 'gris' },
                ` · ${new Date(derniere.get(e.id)).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}${nb.get(e.id) > 1 ? ` · ${nb.get(e.id)} fois` : ''}`)))) : h('p', { class: 'gris petit' }, '—')),
              h('div', {}, h('h4', {}, `Pas encore ouvert (${pas.length})`), pas.length ? h('ul', {}, pas.map((e) => h('li', {}, nom(e)))) : h('p', { class: 'gris petit' }, '—'))));
        }), h('p', { class: 'aide petit' }, 'Visible par les enseignants seulement. Une ouverture = « Ouvrir » ou « Télécharger » dans l’espace élèves.'));
      } catch (e) { vider(el, h('h3', {}, '👁 Consultations des élèves'), h('p', { class: 'aide petit' }, 'Consultations indisponibles : ' + e.message)); }
    })();
    return el;
  }

  // ------------------------------------------------------------------ recherche (titres, auteurs, éditeurs, sommaires)
  function surligner(texte, termes) {
    const t = String(texte ?? ''); if (!termes.length) return t;
    const s = sansAccent(t); if (s.length !== t.length) return t;
    const z = []; for (const m of termes) { let i = s.indexOf(m); while (i >= 0) { z.push([i, i + m.length]); i = s.indexOf(m, i + m.length); } }
    if (!z.length) return t; z.sort((a, b) => a[0] - b[0]);
    const out = []; let pos = 0;
    for (const [a, b] of z) { if (a < pos) continue; if (a > pos) out.push(t.slice(pos, a)); out.push(h('mark', {}, t.slice(a, b))); pos = b; }
    if (pos < t.length) out.push(t.slice(pos)); return out;
  }
  function resultats() {
    const T2 = sansAccent(recherche).split(/\s+/).filter(Boolean);
    const liste = (vue === 'mes' ? mesFiches() : sesLivres);
    const trouves = [];
    for (const l of liste) {
      const tete = sansAccent([l.titre, l.auteur, l.editeur, l.isbn, l.notes, ...(l.savoirs || [])].join(' '));
      const lignes = (l.sommaire || []).filter((e) => { const s = sansAccent(e.t); return T2.every((m) => s.includes(m)); });
      const lignesUn = lignes.length ? lignes : (l.sommaire || []).filter((e) => { const s = sansAccent(e.t); return T2.some((m) => s.includes(m)); });
      const tout = sansAccent(tete + ' ' + (l.sommaire || []).map((e) => e.t).join(' '));
      if (!T2.every((m) => tout.includes(m))) continue;
      trouves.push({ l, lignes: lignesUn, score: (T2.every((m) => tete.includes(m)) ? 1000 : 0) + lignes.length * 10 + lignesUn.length });
    }
    trouves.sort((a, b) => b.score - a.score || compareTitres(a.l.titre, b.l.titre));
    const nl = trouves.reduce((s, x) => s + x.lignes.length, 0);
    return h('div', {}, h('p', { class: 'compte-recherche' }, trouves.length ? `${pluriel(trouves.length, E.fiche, E.fiches)} · ${pluriel(nl, 'passage', 'passages')} du sommaire` : 'Aucun résultat.'),
      h('div', { class: 'livres-biblio' }, trouves.map((x) => carteLivre(x.l, { lignes: x.lignes, termes: T2 }))));
  }

  // ------------------------------------------------------------------ gestion des thèmes / dossiers
  function selectTheme(choisi, { racine = 'Non classé', exclure = null } = {}) {
    const interdits = exclure ? new Set([exclure, ...descendants(exclure).map((t) => t.id)]) : new Set();
    const opts = [h('option', { value: '' }, racine)];
    const parcourir = (id, niv) => sousThemes(id, moi).filter((t) => !interdits.has(t.id)).forEach((t) => { opts.push(h('option', { value: t.id, selected: t.id === choisi }, '   '.repeat(niv) + (niv ? '↳ ' : '') + t.nom)); parcourir(t.id, niv + 1); });
    parcourir(null, 0);
    return h('select', { class: 'champ' }, opts);
  }
  async function nouveauTheme(parent) {
    const nom = h('input', { class: 'champ', placeholder: 'Ex. : ' + E.exempleTheme });
    const r = await fenetre(parent ? `Nouveau sous-${E.theme}` : `Nouveau ${E.theme}`, h('div', { class: 'formulaire' }, h('label', { class: 'large' }, 'Nom', nom),
      h('p', { class: 'aide' }, 'Créez aussi le dossier du même nom sur votre Nuage (le site retient ce chemin pour ouvrir le dossier et ranger les fichiers).')),
    [{ texte: 'Annuler', valeur: null }, { texte: 'Créer', classe: 'principal', action: () => { if (!nom.value.trim()) throw new Error('Donnez un nom.'); return nom.value.trim(); } }]);
    if (!r) return;
    const p = parent ? T.get(parent) : null;
    try {
      const t = await db.ajouter('biblio_themes', { espace: E.cle, parent_id: parent, nom: r, dossier: (p?.dossier ? p.dossier + '/' : '') + r, ordre: Math.max(0, ...sousThemes(parent, moi).map((x) => x.ordre)) + 1 });
      T.set(t.id, t); toast(`${E.Theme} créé`); dessiner();
    } catch (e) { erreur(e); }
  }
  async function modifierTheme(t) {
    const nom = h('input', { class: 'champ', value: t.nom });
    const dossier = h('input', { class: 'champ', value: t.dossier, placeholder: 'ex. ' + E.exempleDossier });
    const parent = selectTheme(t.parent_id, { racine: `Accueil (${E.theme} principal)`, exclure: t.id });
    let image = t.image;
    const apercu = h('div', { class: 'apercu-tuile', style: { backgroundImage: image ? `url("${image}")` : grainDeBois(t.nom) } });
    // image de la tuile : choisie sur l'ordinateur (réduite, gardée avec la tuile), ou « illustration.jpg » dans le dossier sur Nuage
    const fichier = h('input', { type: 'file', accept: 'image/*', onchange: async () => { try { image = await reduireImage(fichier.files[0], 520, 0.72); apercu.style.backgroundImage = `url("${image}")`; } catch (e) { erreur(e); } } });
    const ok = await fenetre(`Modifier le ${E.theme}`, h('div', { class: 'formulaire' },
      h('label', {}, 'Nom de la tuile', nom), h('label', {}, 'Ranger dans', parent),
      h('label', { class: 'large' }, 'Dossier sur Nuage (depuis le dossier partagé)', dossier),
      h('div', { class: 'large' }, h('span', { class: 'lib-form' }, 'Image de la tuile'), apercu, fichier,
        h('p', { class: 'aide' }, 'Choisissez une image (elle est réduite et gardée avec la tuile), ou déposez un fichier nommé « illustration.jpg » (ou .png) dans ce dossier sur Nuage, puis « ↻ Mettre à jour depuis mon dossier ».'),
        h('button', { class: 'lien petit', type: 'button', onclick: () => { image = ''; apercu.style.backgroundImage = grainDeBois(nom.value); } }, 'Revenir au veinage bois'))),
    [{ texte: 'Annuler', valeur: false }, { texte: 'Enregistrer', classe: 'principal', valeur: true }], { large: true });
    if (!ok) return;
    try {
      const v = { nom: nom.value.trim() || t.nom, dossier: dossier.value.trim(), image, parent_id: parent.value ? Number(parent.value) : null };
      await db.modifier('biblio_themes', t.id, v); Object.assign(t, v); toast(`${E.Theme} enregistré`); dessiner();
    } catch (e) { erreur(e); }
  }
  async function supprimerTheme(t) {
    const d = descendants(t.id), n = total(t.id);
    if (!(await confirmer(`Supprimer le ${E.theme}`, `Supprimer le ${E.theme} « ${t.nom} »${d.length ? ` et ses ${d.length} sous-${E.theme}(s)` : ''} ? ${n ? `Ses ${n} ${E.fiche}(s) ne sont pas supprimés : ils passent dans « Non classés ». ` : ''}Les fichiers sur Nuage ne sont pas touchés.`, 'Supprimer'))) return;
    try { await db.supprimer('biblio_themes', t.id); [t, ...d].forEach((x) => T.delete(x.id)); [...L.values()].forEach((l) => { if (l.theme_id && !T.has(l.theme_id)) l.theme_id = null; }); toast(`${E.Theme} supprimé`); if (themeCourant?.id === t.id) location.hash = E.base; else dessiner(); }
    catch (e) { erreur(e); }
  }
  let glisse = null;
  function glisserTuile(el, t) {
    return;   // ordre alphabétique : plus de tri manuel des dossiers
    el.draggable = true;
    el.addEventListener('dragstart', (e) => { glisse = t; e.dataTransfer.effectAllowed = 'move'; el.classList.add('glisse'); });
    el.addEventListener('dragend', () => { glisse = null; el.classList.remove('glisse'); });
    el.addEventListener('dragover', (e) => { if (glisse && glisse !== t && (glisse.parent_id ?? null) === (t.parent_id ?? null)) { e.preventDefault(); el.classList.add('cible'); } });
    el.addEventListener('dragleave', () => el.classList.remove('cible'));
    el.addEventListener('drop', async (e) => {
      e.preventDefault(); el.classList.remove('cible'); if (!glisse || glisse === t) return;
      const f = sousThemes(t.parent_id ?? null, moi).filter((x) => x !== glisse); f.splice(f.indexOf(t), 0, glisse);
      try { for (const [i, x] of f.entries()) if (x.ordre !== i + 1) { await db.modifier('biblio_themes', x.id, { ordre: i + 1 }); x.ordre = i + 1; } } catch (er) { erreur(er); }
      dessiner();
    });
  }

  // glisser-déposer des documents (Mes cours, Mes ressources diverses) : changer leur ordre dans un dossier,
  // ou les déposer sur la tuile d'un dossier pour les y ranger. L'ordre choisi est aussi celui de l'espace élève.
  let glisseL = null;
  const triable = (l) => E.genres && aMoi(l) && vue === 'mes';
  function glisserLivre(el, l) {
    if (!triable(l)) return;
    el.draggable = true; el.classList.add('triable');
    el.querySelectorAll('a, img').forEach((x) => { x.draggable = false; });
    el.title = 'Glisser sur un dossier pour l’y ranger (les documents sont classés par ordre alphabétique)';
    el.prepend(h('span', { class: 'poignee-livre', 'aria-hidden': 'true' }, '⠿'));
    el.addEventListener('dragstart', (e) => { glisseL = l; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(l.id)); } catch { /* rien */ } setTimeout(() => el.classList.add('glisse'), 0); });
    el.addEventListener('dragend', () => { glisseL = null; el.classList.remove('glisse'); document.querySelectorAll('.livre-biblio.avant, .livre-biblio.apres').forEach((x) => x.classList.remove('avant', 'apres')); });
    const cote = (e) => { const r = el.getBoundingClientRect(); return e.clientY < r.top + r.height / 2 ? 'avant' : 'apres'; };
    el.addEventListener('dragover', (e) => {
      return;   // ordre alphabétique : plus de tri manuel
      if (!glisseL || glisseL === l || (glisseL.theme_id ?? null) !== (l.theme_id ?? null)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      const c = cote(e); el.classList.toggle('avant', c === 'avant'); el.classList.toggle('apres', c === 'apres');
    });
    el.addEventListener('dragleave', () => el.classList.remove('avant', 'apres'));
    el.addEventListener('drop', async (e) => {
      if (!glisseL || glisseL === l) return;
      e.preventDefault(); const c = cote(e); el.classList.remove('avant', 'apres');
      const d = glisseL, f = livresDe(l.theme_id ?? null, moi).filter((x) => x !== d && aMoi(x));
      f.splice(f.indexOf(l) + (c === 'apres' ? 1 : 0), 0, d);
      await renumeroter(f);
    });
  }
  async function renumeroter(f) {
    try {
      for (const [i, x] of f.entries()) if (x.ordre !== i + 1) { await db.modifier('biblio_livres', x.id, { ordre: i + 1 }); x.ordre = i + 1; }
      toast('Ordre enregistré');
    } catch (er) { erreur(er); }
    dessiner();
  }
  function deposerDansDossier(el, t) {
    if (!E.genres || !aMoi(t) || vue !== 'mes') return;
    el.addEventListener('dragover', (e) => { if (glisseL && (glisseL.theme_id ?? null) !== t.id) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.classList.add('cible'); } });
    el.addEventListener('dragleave', () => el.classList.remove('cible'));
    el.addEventListener('drop', async (e) => {
      if (!glisseL || (glisseL.theme_id ?? null) === t.id) return;
      e.preventDefault(); el.classList.remove('cible');
      const d = glisseL, fin = Math.max(0, ...livresDe(t.id).map((x) => x.ordre)) + 1;
      try { await db.modifier('biblio_livres', d.id, { theme_id: t.id, ordre: fin }); d.theme_id = t.id; d.ordre = fin; toast(`Rangé dans « ${t.nom} »`); } catch (er) { erreur(er); }
      dessiner();
    });
  }

  // ------------------------------------------------------------------ gestion des fiches
  async function supprimerLivre(l) {
    if (!(await confirmer('Supprimer la fiche', `Supprimer la fiche de « ${l.titre} » ? Le fichier sur votre Nuage n’est pas touché.`, 'Supprimer'))) return;
    try { await db.supprimer('biblio_livres', l.id); L.delete(l.id); toast('Fiche supprimée'); if (livreCourant?.id === l.id) location.hash = l.theme_id ? E.base + '/t-' + l.theme_id : E.base; else dessiner(); }
    catch (e) { erreur(e); }
  }
  async function copierLivre(l) {
    try {
      const { id, proprietaire, theme_id, partage_tous, cree_le, maj_le, ...reste } = l;
      const n = await db.ajouter('biblio_livres', { ...reste, theme_id: null, ordre: 1000 });
      L.set(n.id, n); toast('Copié dans votre espace (« Non classés »)'); location.hash = lienL(n);
    } catch (e) { erreur(e); }
  }
  const versTexte = (som) => (som || []).map((e) => '  '.repeat(e.n || 0) + e.t + (e.p ? ' … ' + e.p : '')).join('\n');
  async function modifierLivre(l, focus = '') {
    const ch = (v, ph = '') => h('input', { class: 'champ', value: v || '', placeholder: ph });
    const titre = ch(l.titre), auteur = ch(l.auteur), editeur = ch(l.editeur), annee = ch(l.annee), isbn = ch(l.isbn, '978…');
      const theme = selectTheme(l.theme_id), cheminF = ch(l.chemin, 'ex. ' + E.exempleChemin), lien = ch(l.lien, 'https://… (facultatif : remplace le chemin)');
    const notes = h('textarea', { class: 'champ', rows: 2 }); notes.value = l.notes || '';
    const som = h('textarea', { class: 'champ saisie-sommaire', rows: 10, placeholder: 'Chapitre 1 - Les bases … 12\n  1.1 Première partie … 14\nChapitre 2 - La suite … 35' }); som.value = versTexte(l.sommaire);
    let vignette = l.vignette, source = l.source, pages = l.pages, savoirsWord = [];
    const couv = h('div', { class: 'apercu-couv' }, couverture(l, 'couv-moyenne'));
    const majCouv = () => vider(couv, couverture({ ...l, vignette, titre: titre.value }, 'couv-moyenne'));
    const propositions = h('div', { class: 'propositions-isbn' });
    // fichier lu sur Nuage (PDF : couverture et sommaire ; Word : sommaire) ; rien n'est gardé sur le site
    let pdfLocal = null;
    async function lireFichier(f) {
      {
        if (/\.docx$/i.test(f.name)) {
          const w = await lireWord(f, ref); if (!w.nb) throw new Error('Aucun titre trouvé dans ce document Word (styles « Titre 1 », « Titre 2 »…).');
          som.value = versTexte(w.sommaire); source = 'word'; savoirsWord = w.savoirs; toast(`${w.nb} titres repris du fichier Word`);
        } else if (/\.pdf$/i.test(f.name)) { pdfLocal?.destroy?.(); pdfLocal = await ouvrirPdf(f); pages = pdfLocal.numPages; toast(`PDF lu : ${pdfLocal.numPages} pages`); }
        else throw new Error('Seuls les PDF et les fichiers Word (.docx) peuvent être lus.');
      }
    }
    const pageCouv = h('input', { class: 'champ court', type: 'number', min: 1, value: 1 });
    const debut = h('input', { class: 'champ court', type: 'number', min: 1, placeholder: 'de' }), fin = h('input', { class: 'champ court', type: 'number', min: 1, placeholder: 'à' });
    const decalage = h('input', { class: 'champ court', type: 'number', value: 0, title: 'Page du PDF − page imprimée (ex. 2 si la page imprimée 1 est la 3e page du PDF)' });
    const exigerPdf = () => { if (!pdfLocal) throw new Error('Lisez d’abord le fichier PDF sur Nuage (« ☁ Lire le fichier sur Nuage »).'); };
    const attente = fenetre(`Modifier « ${l.titre || E.fiche} »`, h('div', { class: 'modif-livre' },
      h('div', { class: 'formulaire' },
        h('label', { class: 'large' }, 'Titre', titre), null,
        h('label', {}, 'Auteur', auteur), h('label', {}, 'Éditeur', editeur), h('label', {}, 'Année', annee),
        h('label', {}, 'ISBN', h('span', { class: 'ligne-lien' }, isbn, h('button', { class: 'btn petit', type: 'button', onclick: () => chercherEnLigne() }, '🔎 Rechercher en ligne'))),
        h('div', { class: 'large' }, propositions),
        h('label', {}, 'Ranger dans', theme), h('label', {}, 'Fichier sur Nuage (chemin)', cheminF), h('label', { class: 'large' }, 'Lien direct', lien),
        h('label', { class: 'large' }, 'Notes', notes)),
      h('fieldset', { class: 'groupe-docs' }, h('legend', {}, 'Lire le fichier (couverture et sommaire)'),
        h('p', { class: 'aide' }, 'Facultatif : le PDF (sur Nuage) pour refaire la couverture ou lire le sommaire, le Word (.docx) pour reprendre ses titres. Le fichier est seulement lu sur Nuage, rien n’est modifié ni gardé sur le site.'),
        h('div', { class: 'boutons-detail' },
          l.chemin && analyserLien(reglagesDe(l.proprietaire)[E.lien]) ? h('button', { class: 'btn petit principal', type: 'button', onclick: async (ev) => {
            const b = ev.currentTarget; b.disabled = true; const avant = b.textContent; b.textContent = 'Lecture sur Nuage…';
            try { await lireFichier(await nuageFichier(reglagesDe(l.proprietaire)[E.lien], cheminF.value.trim() || l.chemin)); } catch (e) { erreur(e); }
            b.disabled = false; b.textContent = avant;
          } }, '☁ Lire le fichier sur Nuage') : h('span', { class: 'aide' }, `Pour lire le fichier, collez le lien de partage de votre dossier « ${E.nomDossierNuage} » dans « ⚙ Réglages Nuage ».`))),
      h('div', { class: 'deux-colonnes-partage' },
        h('div', {}, h('p', { class: 'sous-titre-choix' }, 'Couverture'), couv,
          h('div', { class: 'boutons-detail' }, h('span', {}, 'Page du PDF'), pageCouv, h('button', { class: 'btn petit', type: 'button', onclick: async () => { try { exigerPdf(); vignette = await imagePage(pdfLocal, Number(pageCouv.value) || 1); majCouv(); } catch (e) { erreur(e); } } }, 'Utiliser cette page')),
          vignette ? h('button', { class: 'lien petit', type: 'button', onclick: () => { vignette = ''; majCouv(); } }, 'Sans couverture') : null),
        h('div', {}, h('p', { class: 'sous-titre-choix' }, 'Sommaire'), h('p', { class: 'aide' }, 'Une ligne par titre, « … page » à la fin ; deux espaces devant pour un sous-titre.'), som,
          h('div', { class: 'boutons-detail' },
            h('button', { class: 'btn petit', type: 'button', onclick: async () => { try { exigerPdf(); const s = await signetsPdf(pdfLocal); if (!s.length) throw new Error('Ce PDF n’a pas de signets.'); som.value = versTexte(s); source = 'signets'; } catch (e) { erreur(e); } } }, 'Signets du PDF'),
            h('span', {}, 'Pages du sommaire'), debut, fin, h('span', {}, 'décalage'), decalage,
            h('button', { class: 'btn petit', type: 'button', onclick: async () => { try { exigerPdf(); const d = Number(debut.value) || 1, f2 = Number(fin.value) || d; const lg = await textePages(pdfLocal, d, f2); if (!lg.length) throw new Error('Aucun texte : PDF scanné (saisissez le sommaire à la main).'); som.value = versTexte(sommaireDepuisTexte(lg, Number(decalage.value) || 0)); source = 'page'; } catch (e) { erreur(e); } } }, 'Lire ces pages'))))),
    [{ texte: 'Annuler', valeur: false }, { texte: 'Enregistrer', classe: 'principal', valeur: true }], { large: true });
    async function chercherEnLigne() {
      vider(propositions, h('p', { class: 'aide' }, 'Recherche…'));
      try {
        const q = isbn.value.replace(/[^0-9Xx]/g, '') ? 'isbn:' + isbn.value.replace(/[^0-9Xx]/g, '') : [titre.value && 'intitle:' + titre.value, auteur.value && 'inauthor:' + auteur.value].filter(Boolean).join('+');
        if (!q) throw new Error('Saisissez un ISBN, un titre ou un auteur.');
        const r = await fetch('https://www.googleapis.com/books/v1/volumes?maxResults=5&q=' + encodeURIComponent(q)).then((x) => x.json());
        const items = (r.items || []).map((x) => x.volumeInfo);
        if (!items.length) { vider(propositions, h('p', { class: 'aide' }, 'Rien trouvé.')); return; }
        vider(propositions, items.map((v) => h('div', { class: 'proposition' },
          v.imageLinks?.thumbnail ? h('img', { src: v.imageLinks.thumbnail.replace('http:', 'https:'), alt: '' }) : null,
          h('div', {}, h('b', {}, v.title + (v.subtitle ? ' – ' + v.subtitle : '')), h('small', {}, [(v.authors || []).join(', '), v.publisher, v.publishedDate].filter(Boolean).join(' · ')),
            h('button', { class: 'btn petit', type: 'button', onclick: () => {
              titre.value = v.title + (v.subtitle ? ' – ' + v.subtitle : ''); auteur.value = (v.authors || []).join(', '); editeur.value = v.publisher || ''; annee.value = (v.publishedDate || '').slice(0, 4);
              const i13 = (v.industryIdentifiers || []).find((x) => x.type === 'ISBN_13') || (v.industryIdentifiers || [])[0]; if (i13) isbn.value = i13.identifier;
              if (v.imageLinks?.thumbnail && (!vignette || confirm('Remplacer aussi la couverture par celle trouvée en ligne ?'))) { vignette = v.imageLinks.thumbnail.replace('http:', 'https:'); majCouv(); }
            } }, 'Utiliser')))));
      } catch (e) { vider(propositions, h('p', { class: 'erreur-ia' }, 'Recherche impossible : ' + e.message)); }
    }
    if (focus === 'sommaire') setTimeout(() => som.focus(), 100);
    const ok = await attente;
    if (!ok) { pdfLocal?.destroy?.(); return false; }
    const sommaire = source === 'word' || source === 'ia' ? som.value.split('\n').filter((x) => x.trim()).map((x) => ({ t: x.trim(), p: null, n: Math.min(4, (x.match(/^\s*/)[0].length / 2) | 0) })) : sommaireDepuisTexte(som.value.split('\n'));
    if (sommaire.length && A_COMPLETER[source]) source = 'saisi';
    const ordre = ref.savoirs.map((s) => s.code);
    const v = { titre: titre.value.trim() || l.titre, auteur: auteur.value.trim(), editeur: editeur.value.trim(), annee: annee.value.trim(), isbn: isbn.value.trim(),
      theme_id: theme.value ? Number(theme.value) : null, chemin: cheminF.value.trim(), lien: lien.value.trim(), notes: notes.value.trim(), vignette, sommaire, source, pages };
    if (savoirsWord.length) v.savoirs = [...new Set([...(l.savoirs || []), ...savoirsWord])].sort((a, b) => ordre.indexOf(a) - ordre.indexOf(b));
    try { await db.modifier('biblio_livres', l.id, v); Object.assign(l, v); toast('Fiche enregistrée'); dessiner(); } catch (e) { erreur(e); }
    pdfLocal?.destroy?.();
    return true;
  }
  async function choisirSavoirs(l) {
    const choix = new Set(l.savoirs || []);
    const corps = h('div', { class: 'liste-choix' }, ref.savoirs.map((s) => h('label', { class: 'option' }, h('input', { type: 'checkbox', checked: choix.has(s.code), onchange: (e) => (e.target.checked ? choix.add(s.code) : choix.delete(s.code)) }), h('b', {}, s.code), ' ', s.libelle)));
    if (!(await fenetre('Savoirs associés', corps, [{ texte: 'Annuler', valeur: false }, { texte: 'Valider', classe: 'principal', valeur: true }], { large: true }))) return;
    const ordre = ref.savoirs.map((s) => s.code), v = [...choix].sort((a, b) => ordre.indexOf(a) - ordre.indexOf(b));
    try { await db.modifier('biblio_livres', l.id, { savoirs: v }); l.savoirs = v; dessiner(); } catch (e) { erreur(e); }
  }
  // ajouter des fiches : uniquement des fichiers de Nuage (aucun fichier n'est envoyé ni gardé sur le site)
  async function ajouterLivres(themeId) {
    const lienN = reglage[E.lien], avecNuage = !!analyserLien(lienN);
    if (!avecNuage) {
      const choix = await fenetre(E.ajouter, h('p', {}, `Les ${E.fiches} se créent uniquement à partir des fichiers de votre Nuage : collez d’abord le lien de partage de votre dossier « ${E.nomDossierNuage} » dans « ⚙ Réglages Nuage ».`),
        [{ texte: 'Annuler', valeur: null }, { texte: '⚙ Réglages Nuage', classe: 'principal', valeur: 'reglages' }]);
      if (choix === 'reglages') reglagesPuisMaj();
      return;
    }
    const theme = selectTheme(themeId);
    const lire = h('input', { type: 'checkbox', checked: true });
    // choix dans Nuage : fichiers du dossier du thème (et de ses sous-dossiers) qui n'ont pas encore de fiche
    const choisisN = new Set();
    const zoneN = h('div', { class: 'choix-dossier arbre-pdf choix-nuage' });
    let listeN = null, visiblesN = [];
    const connus = new Set(mesFichesTout().map((l) => l.chemin.normalize('NFC')));
    const dessinerN = () => {
      if (!listeN) return;
      const t = theme.value ? T.get(Number(theme.value)) : null, pfx = t?.dossier ? t.dossier.normalize('NFC') + '/' : '';
      const l = visiblesN = listeN.filter((x) => !x.dossier && x.c.startsWith(pfx) && !connus.has(x.c) && !/(^|\/)illustration\.(jpe?g|png|webp)$/i.test(x.c));
      vider(zoneN, l.length ? l.map((x) => h('label', { class: 'option' }, h('input', { type: 'checkbox', checked: choisisN.has(x.c), onchange: (e) => (e.target.checked ? choisisN.add(x.c) : choisisN.delete(x.c)) }),
        x.c.slice(pfx.length))) : h('p', { class: 'aide' }, pfx ? `Aucun nouveau fichier dans le dossier « ${t.dossier} » sur Nuage.` : 'Aucun fichier sans fiche sur Nuage.'));
    };
    const chargerN = async () => {
      vider(zoneN, h('p', { class: 'aide' }, 'Lecture de votre Nuage…'));
      try { listeN = await nuageListe(lienN); dessinerN(); } catch (e) { vider(zoneN, h('p', { class: 'erreur-ia' }, e.message)); }
    };
    theme.addEventListener('change', dessinerN);
    setTimeout(chargerN, 50);
    const ok = await fenetre(E.ajouter, h('div', { class: 'formulaire' },
      h('label', {}, `Ranger dans le ${E.theme}`, theme),
      h('label', { class: 'case' }, lire, ' Lire les PDF et les Word (sommaire, couverture)'),
      h('div', { class: 'large' }, h('p', { class: 'sous-titre-choix' }, `☁ Dans mon Nuage (fichiers du ${E.theme} choisi qui n’ont pas encore de fiche)`), zoneN,
        h('div', { class: 'boutons-detail' }, h('button', { class: 'btn petit', type: 'button', onclick: () => { visiblesN.forEach((x) => choisisN.add(x.c)); dessinerN(); } }, 'Tout cocher'),
          h('a', { class: 'btn petit', href: accueilNuage(lienN), target: '_blank', rel: 'noopener' }, '📂 Ouvrir mon Nuage'))),
      h('p', { class: 'aide large' }, 'Un fichier à ajouter ? Déposez-le d’abord dans votre dossier sur Nuage. Le site crée une fiche par fichier choisi et lit les PDF (pages, sommaire, couverture) et les Word (titres) ; les fichiers restent sur Nuage, rien n’est gardé sur le site ni modifié sur Nuage.')),
    [{ texte: 'Annuler', valeur: false }, { texte: '＋ Créer les fiches', classe: 'principal', action: () => { if (!choisisN.size) throw new Error('Cochez au moins un fichier de Nuage.'); return true; } }], { large: true });
    if (!ok) return;
    const t = theme.value ? T.get(Number(theme.value)) : null;
    const tailles = new Map((listeN || []).map((x) => [x.c, x.taille]));
    const parDossier = new Map([...T.values()].filter(aMoi).map((x) => [x.dossier.normalize('NFC'), x]));
    await creerFiches([
      ...[...choisisN].map((c) => ({ chemin: c, taille: tailles.get(c), charger: () => nuageFichier(lienN, c), themeId: parDossier.get(c.split('/').slice(0, -1).join('/'))?.id ?? t?.id ?? null })),
    ], lire.checked);
  }
  async function creerFiches(liste, lireFichiers) {
    const pr = progression('Création des fiches'); let n = 0;
    try {
      for (const [i, x] of liste.entries()) {
        pr.maj(i, liste.length, x.chemin.split('/').pop());
        const nom = x.chemin.split('/').pop(), titre = nom.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').trim();
        let info = { pages: null, sommaire: [], source: '', vignette: '', savoirs: [] };
        const aLire = lireFichiers && /\.(pdf|docx)$/i.test(nom) && (x.f || x.charger) && !(x.taille > 80 * 1024 * 1024);
        let f = null;
        if (aLire) { try { f = x.f || await x.charger(); } catch { info = { ...info, source: /\.pdf$/i.test(nom) ? 'erreur' : '' }; } }
        if (f && /\.pdf$/i.test(nom)) { try { info = { ...info, ...(await lirePdf(f)) }; } catch { info = { ...info, source: 'erreur' }; } }
        if (f && /\.docx$/i.test(nom)) { try { const w = await lireWord(f, ref); info = { ...info, sommaire: w.sommaire, savoirs: w.savoirs, source: 'word' }; } catch { /* Word illisible */ } }
        const dossierParent = x.chemin.split('/').slice(-2, -1)[0] || '';
        const v = { espace: E.cle, theme_id: x.themeId, titre: info.titreMeta && info.titreMeta.length > 3 && !/^microsoft|untitled|sans titre/i.test(info.titreMeta) ? info.titreMeta : titre,
          chemin: x.chemin, pages: info.pages, sommaire: info.sommaire, source: info.source, vignette: info.vignette, savoirs: info.savoirs || [], ordre: 1000 + i };
        if (E.genres) v.genre = (/corrig/i.test(titre) && 'corrige') || genreDepuisNom(dossierParent) || genreDepuisNom(titre) || 'cours';
        let l;
        try { l = await db.ajouter('biblio_livres', v); }
        catch (e) { if (/existe déjà|duplicate/i.test(e.message)) continue; throw e; }   // fiche déjà créée pour ce fichier (script 65)
        L.set(l.id, l); n++;
      }
    } catch (e) { erreur(e); }
    pr.fin(); toast(`${n} fiche(s) créée(s)`); dessiner(); verifierNuage();
  }

  // ------------------------------------------------------------------ mise à jour depuis le dossier synchronisé
  // le contenu du dossier « Mes cours » / « Bibliothèque » : lu directement sur Nuage (relais) ; jamais depuis l'ordinateur
  async function lireDossierNuage() {
    const lienN = reglage[E.lien];
    if (!analyserLien(lienN)) {
      const choix = await fenetre('Mettre à jour depuis mon dossier', h('div', {},
        h('p', {}, `Pour que le site lise directement votre dossier « ${E.nomDossierNuage} » sur Nuage, collez d’abord son lien de partage dans « ⚙ Réglages Nuage ».`)),
      [{ texte: 'Annuler', valeur: null }, { texte: '⚙ Réglages Nuage', classe: 'principal', valeur: 'reglages' }]);
      if (choix === 'reglages') reglagesPuisMaj();
      return null;
    }
    const pr = progression(`Lecture de votre dossier « ${E.nomDossierNuage} » sur Nuage…`);
    try {
      const l = await nuageListe(lienN, { force: true });
      pr.fin();
      const r = l.filter((x) => !x.dossier).map((x) => ({ c: x.c, taille: x.taille, charger: () => nuageFichier(lienN, x.c) }));
      r.dossiers = l.filter((x) => x.dossier).map((x) => x.c);
      return r;
    } catch (e) {
      pr.fin();
      const choix = await fenetre('Lecture de Nuage impossible', h('div', {}, h('p', { class: 'erreur-ia' }, e.message),
        h('p', { class: 'aide' }, 'Vérifiez le lien de partage dans « ⚙ Réglages Nuage » (« ☁ Tester la lecture de mes dossiers »). Le relais « nuage » doit aussi être installé une fois dans Supabase par l’administrateur (voir l’aide, « Mes ressources »).')),
      [{ texte: 'Fermer', valeur: null }]);
      return choix ? null : null;
    }
  }

  // réglages Nuage : si le lien de ce dossier change, on propose de remettre le site en accord avec le nouveau dossier
  async function reglagesPuisMaj() {
    const avant = String(reglage[E.lien] || '').trim();
    await dialogueReglages(ctx, async () => {
      const apres = String(reglagesDe(moi)[E.lien] || '').trim();
      if (apres && apres !== avant && analyserLien(apres) && await confirmer('Lien de partage modifié',
        `Le lien de votre dossier « ${E.nomDossierNuage} » a changé. Mettre le site à jour maintenant d’après ce dossier (nouveaux fichiers, fichiers déplacés, ${E.themes} et fiches qui n’y sont plus) ?`, 'Mettre à jour')) {
        reglage[E.lien] = apres;
        await mettreAJour();
      }
      recharger();
    });
  }
  // auto : synchronisation silencieuse à l'ouverture : fiches créées pour les nouveaux fichiers, fichiers déplacés suivis,
  // nouveaux dossiers, images ; fiches et dossiers dont le fichier n'est plus partagé sur Nuage supprimés
  // (sauf lecture douteuse de Nuage : dossier lu vide ou presque tout introuvable)
  async function mettreAJour({ auto = false } = {}) {
    let lus;
    if (auto) {
      const lienN = reglage[E.lien];
      if (!analyserLien(lienN)) return false;
      try { const l = await nuageListe(lienN); lus = l.filter((x) => !x.dossier).map((x) => ({ c: x.c, taille: x.taille, charger: () => nuageFichier(lienN, x.c) })); lus.dossiers = l.filter((x) => x.dossier).map((x) => x.c); }
      catch { return false; }
    } else lus = await lireDossierNuage();
    if (!lus) return false;
    const nfc = (x) => String(x || '').normalize('NFC');
    const nomDe = (c) => nfc(c).split('/').pop().toLowerCase();
    const dirDe = (c) => nfc(c).split('/').slice(0, -1).join('/');
    let fichiers = lus.filter((x) => x.c && !ignore(x.c));
    // les images de tuiles « illustration.* » ne sont pas des fiches
    const images = new Map(fichiers.filter((x) => /(^|\/)illustration\.(jpe?g|png|webp)$/i.test(x.c)).map((x) => [dirDe(x.c), x]));
    fichiers = fichiers.filter((x) => !/(^|\/)illustration\.(jpe?g|png|webp)$/i.test(x.c) && !/\.(js|py|bat|command|sh|ini|db|tmp|lnk)$/i.test(x.c));   // pages .html comprises : ce sont des ressources
    const mesT = [...T.values()].filter(aMoi), parDossier = new Map(mesT.filter((t) => t.dossier).map((t) => [nfc(t.dossier), t]));
    const connus = new Set(mesFichesTout().filter((l) => l.chemin).map((l) => nfc(l.chemin)));
    try { (await db.lire('biblio_livres', `espace=eq.${E.cle}&proprietaire=eq.${moi}&select=chemin`)).forEach((l) => l.chemin && connus.add(nfc(l.chemin))); } catch { /* liste locale */ }
    let nouveaux = fichiers.filter((x) => !connus.has(nfc(x.c)));
    const presents = new Set(fichiers.map((x) => nfc(x.c)));
    // fiches dont le fichier n'est pas dans le dossier partagé (ou qui n'y sont rattachées par aucun chemin)
    let disparus = mesFichesTout().filter((l) => !l.chemin || !presents.has(nfc(l.chemin)));
    // fichiers déplacés ou renommés de dossier (même nom de fichier, un seul candidat) : la fiche suit le fichier
    // (sommaire, savoirs, partages, publications et liens du séquençage sont gardés)
    const deplaces = [], pris = new Set();
    for (const l of disparus) {
      if (!l.chemin) continue;
      const c = nouveaux.filter((x) => nomDe(x.c) === nomDe(l.chemin) && !pris.has(x.c));
      if (c.length === 1 && disparus.filter((y) => nomDe(y.chemin) === nomDe(l.chemin)).length === 1) { deplaces.push({ l, x: c[0] }); pris.add(c[0].c); }
    }
    nouveaux = nouveaux.filter((x) => !pris.has(x.c));
    disparus = disparus.filter((l) => !deplaces.some((d) => d.l === l));
    // dossiers présents sur Nuage (avec leurs parents), dossiers à créer, dossiers qui n'y sont plus
    const presentsD = new Set();
    const ajouterD = (d) => { const p = nfc(d).split('/'); for (let k = 1; k <= p.length; k++) presentsD.add(p.slice(0, k).join('/')); };
    fichiers.forEach((x) => { const d = dirDe(x.c); if (d) ajouterD(d); });
    (lus.dossiers || []).forEach(ajouterD);
    // fiches déjà connues dont le dossier sur le site ne correspond pas à leur dossier sur Nuage : elles y seront rangées
    // (le site reproduit l'arborescence de Nuage ; un fichier à la racine du dossier partagé reste « Non classé »)
    const dossierAttendu = (l) => { const d = dirDe(l.chemin); return d === 'Livres' ? '' : d; };
    const aRanger = mesFichesTout().filter((l) => l.chemin && presents.has(nfc(l.chemin)) && !deplaces.some((x) => x.l === l)
      && (dossierAttendu(l) ? (parDossier.get(dossierAttendu(l))?.id ?? 'à créer') : null) !== (l.theme_id ?? null));
    const dossiers = [...new Set([...nouveaux.map((x) => x.c), ...deplaces.map((d) => d.x.c), ...aRanger.map((l) => l.chemin)].map(dirDe).filter(Boolean))];
    const aCreer = [...new Set(dossiers.flatMap((d) => d.split('/').map((_, i, a) => a.slice(0, i + 1).join('/'))))].filter((d) => d !== 'Livres' && !parDossier.has(d)).sort();
    // dossiers qui ne correspondent plus à rien sur Nuage : leur chemin (ou, s'ils n'ont pas de chemin enregistré,
    // celui formé par leurs noms) n'existe pas dans le dossier lu, et ils ne contiendront plus aucun fichier présent sur Nuage
    const cheminEff = (t) => nfc(t.dossier) || chemin(t).map((x) => x.nom).join('/');
    const themeFinal = new Map(mesFichesTout().map((l) => [l, l.theme_id ?? null]));
    for (const { l, x } of deplaces) themeFinal.set(l, parDossier.get(dirDe(x.c))?.id ?? -1);   // -1 : dossier qui va être créé
    for (const l of aRanger) themeFinal.set(l, dossierAttendu(l) ? (parDossier.get(dossierAttendu(l))?.id ?? -1) : null);
    const contientPresent = (t) => { const ids = new Set([t.id, ...descendants(t.id).map((x) => x.id)]);
      return mesFichesTout().some((l) => ids.has(themeFinal.get(l)) && presents.has(nfc(l.chemin)) && !disparus.includes(l)); };
    const sansNumero = (c) => c.split('/').map((x) => x.replace(/^\d+\s*-\s*/, '').toLowerCase()).join('/');
    const presentsNoms = new Set([...presentsD].map(sansNumero));
    const surNuage = (t) => (t.dossier ? presentsD.has(nfc(t.dossier)) : presentsNoms.has(sansNumero(cheminEff(t))));
    const dossiersPartis = fichiers.length ? mesT.filter((t) => !surNuage(t) && !contientPresent(t)) : [];
    // tuiles déjà créées : image « illustration.* » ajoutée depuis dans le dossier Nuage
    const illus = mesT.filter((t) => !t.image && images.has(nfc(t.dossier)));
    // prudence : un dossier vide ou presque tout « introuvable » fait penser à un mauvais lien
    const suspect = !fichiers.length;   // dossier lu vide : sans doute une lecture ratée de Nuage, rien n'est supprimé
    const lire = h('input', { type: 'checkbox', checked: true });
    const retirer = h('input', { type: 'checkbox', checked: !suspect }), retirerD = h('input', { type: 'checkbox', checked: !suspect });
    if (auto && (suspect || !(nouveaux.length || deplaces.length || aRanger.length || aCreer.length || illus.length || disparus.length || dossiersPartis.length))) return false;
    if (auto) lire.checked = false;   // ajout rapide : titre et dossier (le sommaire se complète avec « Mettre à jour » ou depuis la fiche)
    const liste = (l, f) => (l.length ? ' : ' + l.slice(0, 8).map(f).join(', ') + (l.length > 8 ? '…' : '') : '');
    const ok = auto || await fenetre('Mettre à jour depuis mon dossier', h('div', {},
      h('p', {}, `Dossier lu : ${pluriel(fichiers.length, 'fichier', 'fichiers')}.`),
      suspect ? h('p', { class: 'avertissement' }, fichiers.length ? `⚠ La plupart de vos ${E.fiches} sont introuvables dans ce dossier : vérifiez le lien de partage dans « ⚙ Réglages Nuage ». Rien ne sera supprimé si vous ne cochez pas les cases.`
        : `⚠ Le dossier lu est vide : vérifiez le lien de partage. Rien ne sera supprimé.`) : null,
      h('ul', { class: 'conseils-cours' },
        h('li', {}, h('b', {}, pluriel(nouveaux.length, 'nouveau fichier', 'nouveaux fichiers')), liste(nouveaux, (x) => x.c.split('/').pop())),
        deplaces.length ? h('li', {}, h('b', {}, pluriel(deplaces.length, 'fichier déplacé', 'fichiers déplacés')), ' (la fiche suit le fichier, rien n’est perdu)', liste(deplaces, (d) => d.l.titre)) : null,
        aRanger.length ? h('li', {}, h('b', {}, pluriel(aRanger.length, 'fiche à ranger', 'fiches à ranger')), ' dans leur dossier, comme sur Nuage', liste(aRanger, (l) => l.titre)) : null,
        h('li', {}, h('b', {}, pluriel(aCreer.length, 'nouveau ' + E.theme, 'nouveaux ' + E.themes)), liste(aCreer, (d) => d.split('/').pop())),
        illus.length ? h('li', {}, h('b', {}, pluriel(illus.length, 'image de tuile', 'images de tuiles')), ' (illustration)', liste(illus, (t) => t.nom)) : null,
        h('li', {}, h('b', {}, pluriel(disparus.length, 'fiche dont le fichier n’est plus sur Nuage', 'fiches dont le fichier n’est plus sur Nuage')), liste(disparus, (l) => l.titre)),
        dossiersPartis.length ? h('li', {}, h('b', {}, pluriel(dossiersPartis.length, E.theme + ' qui n’est plus sur Nuage', E.themes + ' qui ne sont plus sur Nuage')), liste(dossiersPartis, (t) => t.nom)) : null),
      nouveaux.length ? h('label', { class: 'case' }, lire, ' Lire les nouveaux PDF et Word (sommaire, couverture) — plus long') : null,
      disparus.length && fichiers.length ? h('label', { class: 'case' }, retirer, ` Supprimer les ${E.fiches} dont le fichier n’est plus sur Nuage`) : null,
      dossiersPartis.length ? h('label', { class: 'case' }, retirerD, ` Supprimer les ${E.themes} qui ne sont plus sur Nuage (ce qu’ils contiennent encore passe dans « Non classés »)`) : null,
      h('p', { class: 'aide' }, `Une fiche supprimée perd son sommaire, ses savoirs, ses partages et sa publication aux élèves (les fiches déplacées gardent tout). Seuls les noms des fichiers et dossiers sont lus (et les nouveaux PDF et Word, si coché), en lecture seule : rien n’est modifié sur votre Nuage.`)),
    [{ texte: 'Annuler', valeur: false }, { texte: 'Mettre à jour', classe: 'principal', valeur: true }], { large: true });
    if (!ok) return false;
    let bilan = auto && nouveaux.length ? ['Nuage : ' + pluriel(nouveaux.length, 'nouveau fichier ajouté', 'nouveaux fichiers ajoutés')] : [];
    try {
      for (const d of aCreer) {
        const parts = d.split('/'), nom = parts.pop().replace(/^\d+\s*-\s*/, ''), parentD = parts.join('/');
        const parent = parDossier.get(parentD) || null;
        const ordre = Math.max(0, ...sousThemes(parent?.id ?? null, moi).map((x) => x.ordre)) + 1;
        let image = '';
        if (images.has(d)) { try { image = await reduireImage(await images.get(d).charger(), 520, 0.72); } catch { /* image illisible */ } }
        let t;
        try { t = await db.ajouter('biblio_themes', { espace: E.cle, parent_id: parent?.id ?? null, nom, dossier: d, ordre, image }); }
        catch (e) {   // déjà créé (autre page, script 65) : on le reprend
          if (!/existe déjà|duplicate/i.test(e.message)) throw e;
          t = (await db.lire('biblio_themes', `espace=eq.${E.cle}&proprietaire=eq.${moi}&dossier=eq.${encodeURIComponent(d)}`))[0]; if (!t) throw e;
        }
        T.set(t.id, t); parDossier.set(d, t);
      }
      for (const t of illus) { try { const image = await reduireImage(await images.get(nfc(t.dossier)).charger(), 520, 0.72); await db.modifier('biblio_themes', t.id, { image }); t.image = image; } catch { /* image illisible */ } }
      for (const { l, x } of deplaces) {
        const v = { chemin: x.c, theme_id: parDossier.get(dirDe(x.c))?.id ?? null };
        await db.modifier('biblio_livres', l.id, v); Object.assign(l, v);
      }
      if (deplaces.length) bilan.push(pluriel(deplaces.length, 'fiche déplacée', 'fiches déplacées'));
      for (const l of aRanger) {
        const v = { theme_id: dossierAttendu(l) ? (parDossier.get(dossierAttendu(l))?.id ?? null) : null };
        if ((v.theme_id ?? null) === (l.theme_id ?? null)) continue;
        await db.modifier('biblio_livres', l.id, v); Object.assign(l, v);
      }
      if (aRanger.length) bilan.push(pluriel(aRanger.length, 'fiche rangée dans son dossier', 'fiches rangées dans leur dossier'));
      if (retirer.checked && disparus.length && fichiers.length) { for (const l of disparus) { await db.supprimer('biblio_livres', l.id); L.delete(l.id); } bilan.push(pluriel(disparus.length, 'fiche supprimée', 'fiches supprimées')); }
      if (retirerD.checked && dossiersPartis.length) {
        // les plus profonds d'abord ; un dossier dont le parent est déjà supprimé l'est avec lui
        const prof = (t) => chemin(t).length;
        for (const t of [...dossiersPartis].sort((a, b) => prof(b) - prof(a))) {
          if (!T.has(t.id)) continue;
          await db.supprimer('biblio_themes', t.id); [t, ...descendants(t.id)].forEach((x) => T.delete(x.id));
        }
        [...L.values()].forEach((l) => { if (l.theme_id && !T.has(l.theme_id)) l.theme_id = null; });
        bilan.push(pluriel(dossiersPartis.length, E.theme + ' supprimé', E.themes + ' supprimés'));
      }
    } catch (e) { erreur(e); }
    if (bilan.length) toast(bilan.join(' · '));
    await creerFiches(nouveaux.map((x) => ({ f: x.f, charger: x.charger, taille: x.taille, chemin: x.c, themeId: parDossier.get(dirDe(x.c))?.id ?? null })), lire.checked);
    if (!nouveaux.length) recharger();
    return true;
  }

  // ------------------------------------------------------------------ publication pour les élèves
  async function publierEleves(cle, x) {
    const actuelles = pubsDe(cle, x.id), promos = [...ctx.promotions].sort((a, b) => b.annee_debut - a.annee_debut);
    const cases = new Map(promos.map((p) => [p.id, h('input', { type: 'checkbox', checked: actuelles.some((y) => y.promotion_id === p.id) || (!actuelles.length && p.id === ctx.promo?.id) })]));
    const date = h('input', { class: 'champ', type: 'date', value: actuelles[0]?.a_partir_de || '' });
    const herite = cle === 'livre_id' ? publieHerite(x) : null;
    const nom = cle === 'theme_id' ? `le dossier « ${x.nom} »` : `« ${x.titre} »`;
    const ok = await fenetre(`Publier ${nom} aux élèves`, h('div', { class: 'formulaire' },
      h('p', { class: 'aide large' }, cle === 'theme_id'
        ? 'Les élèves des promotions cochées verront dans « Mes cours » de leur espace tous les documents de ce dossier et de ses sous-dossiers, y compris ceux ajoutés plus tard. Ils les ouvrent et les téléchargent ; ils ne voient jamais l’adresse de votre Nuage.'
        : 'Les élèves des promotions cochées verront ce document dans « Mes cours » de leur espace (titre, type, sommaire, savoirs) et pourront l’ouvrir et le télécharger. Ils ne voient jamais l’adresse de votre Nuage.'),
      herite ? h('p', { class: 'info-partage large' }, `👁 Déjà visible par le dossier « ${herite.nom} ».`) : null,
      h('div', { class: 'large' }, h('span', { class: 'lib-form' }, 'Promotions'), h('div', { class: 'liste-choix' }, promos.map((p) => h('label', { class: 'option' }, cases.get(p.id), 'Promotion ' + p.libelle)))),
      h('label', {}, 'Visible à partir du (facultatif)', date)),
    [{ texte: 'Annuler', valeur: false }, { texte: 'Enregistrer', classe: 'principal', valeur: true }], { large: true });
    if (!ok) return;
    try {
      const voulues = promos.filter((p) => cases.get(p.id).checked).map((p) => p.id);
      await enregistrerEleves(cle, x, voulues, date.value);
      toast(voulues.length ? 'Visible des élèves' : 'Retiré de l’espace élèves'); dessiner();
    } catch (e) { erreur(e); }
  }
  async function enregistrerEleves(cle, x, voulues, dateV = '') {
    dateV = dateV || '';
    const actuelles = pubsDe(cle, x.id).filter((p) => p.origine !== 'auto');
    const garder = (p) => voulues.includes(p.promotion_id) && (p.a_partir_de || '') === dateV;
    for (const p of actuelles) if (!garder(p)) await db.supprimer('publications_eleves', p.id);
    const reste = (C.publications = (C.publications || []).filter((p) => !(p[cle] === x.id && p.origine !== 'auto' && !garder(p))));
    const ajout = voulues.filter((pid) => !reste.some((p) => p[cle] === x.id && p.promotion_id === pid && p.origine !== 'auto')).map((pid) => ({ [cle]: x.id, promotion_id: pid, a_partir_de: dateV || null }));
    if (ajout.length) C.publications.push(...(await db.ajouter('publications_eleves', ajout)));
  }

  // ------------------------------------------------------------------ partage
  async function enregistrerPartage(cle, x, r) {
    if (r.tous !== x.partage_tous) { await db.modifier(cle === 'theme_id' ? 'biblio_themes' : 'biblio_livres', x.id, { partage_tous: r.tous }); x.partage_tous = r.tous; }
    const avant = partagesDe(cle, x.id), voulus = new Set(r.qui);
    for (const p of avant) if (!voulus.has(p.destinataire)) await db.supprimer('biblio_partages', p.id);
    const ajout = [...voulus].filter((u) => !avant.some((p) => p.destinataire === u)).map((u) => ({ [cle]: x.id, destinataire: u }));
    const nouveaux = ajout.length ? await db.ajouter('biblio_partages', ajout) : [];
    C.partages = P().filter((p) => !(p[cle] === x.id && !voulus.has(p.destinataire))).concat(nouveaux);
  }
  // section « classe » de la fenêtre de partage (si la table des publications est disponible)
  function elevesPartage(cle, x) {
    if (!avecEleves || !aMoi(x)) return null;
    const actuelles = pubsDe(cle, x.id).filter((p) => p.origine !== 'auto'), herite = cle === 'livre_id' ? publieHerite(x) : null, auto = cle === 'livre_id' && autoDe(x).length ? '📌 Mobilisé dans le séquençage : déjà visible des élèves de ' + autoDe(x).map((a) => libPromo(a.promotion_id)).join(', ') + '.' : null;
    return { promos: [...ctx.promotions].sort((a, b) => b.annee_debut - a.annee_debut), coches: actuelles.map((p) => p.promotion_id), date: actuelles[0]?.a_partir_de || '',
      texte: (cle === 'theme_id' ? 'Les élèves des promotions cochées voient dans « Mes cours » de leur espace tout ce dossier, sous-dossiers compris (y compris ce qui y sera ajouté plus tard).' : 'Les élèves des promotions cochées voient ce document dans « Mes cours » de leur espace et peuvent l’ouvrir et le télécharger.')
        + ' Ils ne voient jamais l’adresse de votre Nuage.' + (herite ? ` Déjà visible par le dossier « ${herite.nom} ».` : '') + (auto ? ' ' + auto : '') };
  }
  async function partagerUn(cle, x) {
    const nom = cle === 'theme_id' ? `le ${E.theme} « ${x.nom} »` : `« ${x.titre} »`;
    const r = await dialoguePartage(`Partager ${nom}`, cle === 'theme_id'
      ? `Les collègues choisis verront ce ${E.theme}, ses sous-${E.themes} et toutes leurs fiches (y compris celles ajoutées plus tard), en consultation. Pour ouvrir les fichiers, ils utilisent le lien de partage de votre dossier « ${E.nomDossierNuage} » sur Nuage.`
      : `Les collègues choisis verront cette fiche (sommaire, couverture) en consultation. Pour ouvrir le fichier, ils utilisent le lien de partage de votre dossier « ${E.nomDossierNuage} » sur Nuage.`,
    { tous: x.partage_tous, qui: partagesDe(cle, x.id).map((p) => p.destinataire), moi, eleves: elevesPartage(cle, x) });
    if (!r) return;
    try {
      await enregistrerPartage(cle, x, r);
      if (r.promos && avecEleves) await enregistrerEleves(cle, x, r.promos, r.date);
      toast(r.tous || r.qui.length || r.promos?.length ? 'Partage enregistré' : 'De nouveau privé'); dessiner();
    } catch (e) { erreur(e); }
  }
  async function partagerLot() {
    const coches = new Set();
    const boite = h('div', { class: 'choix-dossier arbre-pdf' });
    const dessinerArbre = () => {
      const ligneL = (l, prof) => h('label', { class: 'option', style: { paddingLeft: 8 + prof * 18 + 'px' } }, h('input', { type: 'checkbox', checked: coches.has('l' + l.id), onchange: (e) => { e.target.checked ? coches.add('l' + l.id) : coches.delete('l' + l.id); } }), E.iconeFiche + ' ', l.titre,
        estPartage(l, 'livre_id') ? h('small', { class: 'deja-partage' }, ' 👥') : null);
      const ligneT = (t, prof) => [h('label', { class: 'option', style: { paddingLeft: 8 + prof * 18 + 'px' } }, h('input', { type: 'checkbox', checked: coches.has('t' + t.id), onchange: (e) => { e.target.checked ? coches.add('t' + t.id) : coches.delete('t' + t.id); } }), '📁 ', h('b', {}, t.nom), h('small', { class: 'gris' }, ` (${E.theme} entier, ${total(t.id)} ${E.fiche}(s))`),
        estPartage(t, 'theme_id') ? h('small', { class: 'deja-partage' }, ' 👥') : null),
      ...sousThemes(t.id, moi).flatMap((s) => ligneT(s, prof + 1)), ...livresDe(t.id).map((l) => ligneL(l, prof + 1))];
      vider(boite, sousThemes(null, moi).flatMap((t) => ligneT(t, 0)), livresDe(null, moi).map((l) => ligneL(l, 0)));
    };
    dessinerArbre();
    const qui = new Set(), tous = h('input', { type: 'checkbox' }), classes = new Set();
    const promos = [...ctx.promotions].sort((a, b) => b.annee_debut - a.annee_debut);
    const autres = (await chargerCollegues()).filter((c) => c.id !== moi);
    const mode = h('select', { class: 'champ' }, h('option', { value: 'ajouter' }, 'Ajouter ces collègues (garder les partages existants)'), h('option', { value: 'retirer' }, 'Retirer ces collègues'),
      h('option', { value: 'remplacer' }, 'Partager uniquement avec eux (remplacer)'), h('option', { value: 'prive' }, 'Rendre privé (retirer tous les partages)'));
    const ok = await fenetre(`Partager des ${E.fiches}`, h('div', { class: 'partage-lot' },
      h('p', { class: 'aide' }, `Cochez une ou plusieurs fiches, ou des ${E.themes} entiers, puis les collègues${avecEleves ? ' et / ou une promotion d’élèves' : ''}. Ils consultent les fiches et ouvrent les fichiers par le lien de partage de votre dossier « ${E.nomDossierNuage} » ; ils ne modifient rien.`),
      h('div', { class: 'deux-colonnes-partage' },
        h('div', {}, h('p', { class: 'sous-titre-choix' }, `1. Les ${E.fiches}`),
          h('div', { class: 'boutons-detail' }, h('button', { class: 'btn petit', type: 'button', onclick: () => { [...T.values()].filter(aMoi).filter((t) => !t.parent_id).forEach((t) => coches.add('t' + t.id)); livresDe(null, moi).forEach((l) => coches.add('l' + l.id)); dessinerArbre(); } }, 'Tout cocher'),
            h('button', { class: 'btn petit', type: 'button', onclick: () => { coches.clear(); dessinerArbre(); } }, 'Tout décocher')), boite),
        h('div', {}, h('p', { class: 'sous-titre-choix' }, '2. Les collègues'),
          h('label', { class: 'option tous' }, tous, h('b', {}, 'Toute l’équipe')),
          h('div', { class: 'liste-choix' }, autres.map((c) => h('label', { class: 'option' }, h('input', { type: 'checkbox', onchange: (e) => (e.target.checked ? qui.add(c.id) : qui.delete(c.id)) }), c.nom))),
          avecEleves ? [h('p', { class: 'sous-titre-choix' }, '… et / ou les élèves (classe entière)'),
            h('div', { class: 'liste-choix' }, promos.map((p) => h('label', { class: 'option' }, h('input', { type: 'checkbox', onchange: (e) => (e.target.checked ? classes.add(p.id) : classes.delete(p.id)) }), '🎓 Promotion ' + p.libelle))),
            h('small', { class: 'gris' }, 'Les élèves voient les documents dans « Mes cours » de leur espace ; pour un dossier, aussi ceux ajoutés plus tard.')] : null,
          h('p', { class: 'sous-titre-choix' }, '3. Action'), mode))),
    [{ texte: 'Annuler', valeur: false }, { texte: 'Appliquer', classe: 'principal', action: () => {
      if (!coches.size) throw new Error(`Cochez au moins une fiche ou un ${E.theme}.`);
      if (mode.value !== 'prive' && !qui.size && !tous.checked && !classes.size) throw new Error(avecEleves ? 'Cochez au moins un collègue, « Toute l’équipe » ou une promotion.' : 'Cochez au moins un collègue (ou « Toute l’équipe »).');
      return true;
    } }], { large: true });
    if (!ok) return;
    try {
      for (const c of coches) {
        const cle = c[0] === 't' ? 'theme_id' : 'livre_id', x = (c[0] === 't' ? T : L).get(Number(c.slice(1)));
        if (!x) continue;
        const actuels = new Set(partagesDe(cle, x.id).map((p) => p.destinataire)), m = mode.value;
        if (m === 'prive' || qui.size || tous.checked) {
          const voulus = m === 'ajouter' ? [...new Set([...actuels, ...qui])] : m === 'retirer' ? [...actuels].filter((u) => !qui.has(u)) : m === 'remplacer' ? [...qui] : [];
          const tousV = m === 'ajouter' ? (tous.checked || x.partage_tous) : m === 'retirer' ? (tous.checked ? false : x.partage_tous) : m === 'remplacer' ? tous.checked : false;
          await enregistrerPartage(cle, x, { tous: tousV, qui: voulus });
        }
        if (avecEleves && (m === 'prive' || classes.size)) {
          const pubs = pubsDe(cle, x.id), avant = new Set(pubs.map((p) => p.promotion_id));
          const voulues = m === 'ajouter' ? new Set([...avant, ...classes]) : m === 'retirer' ? new Set([...avant].filter((p) => !classes.has(p))) : m === 'remplacer' ? new Set(classes) : new Set();
          for (const p of pubs) if (!voulues.has(p.promotion_id)) { await db.supprimer('publications_eleves', p.id); C.publications = C.publications.filter((y) => y.id !== p.id); }
          const ajout = [...voulues].filter((pid) => !avant.has(pid)).map((pid) => ({ [cle]: x.id, promotion_id: pid }));
          if (ajout.length) C.publications.push(...(await db.ajouter('publications_eleves', ajout)));
        }
      }
      toast('Partages enregistrés');
    } catch (e) { erreur(e); }
    dessiner();
  }

  // ------------------------------------------------------------------ choix des documents visibles des élèves (sur le site)
  async function choisirPourEleves() {
    const promos = [...ctx.promotions].sort((a, b) => b.annee_debut - a.annee_debut);
    if (!promos.length) { erreur(new Error('Aucune promotion.')); return; }
    let pid = (ctx.promo && promos.some((p) => p.id === ctx.promo.id)) ? ctx.promo.id : promos[0].id;
    const coches = new Set();       // 't12' (dossier) ou 'l34' (document) : publications manuelles voulues pour la promotion pid
    const initial = () => { coches.clear(); (C.publications || []).filter((p) => p.promotion_id === pid && p.proprietaire === moi && (p.livre_id ? L.get(p.livre_id) : T.get(p.theme_id)))
      .forEach((p) => coches.add(p.theme_id ? 't' + p.theme_id : 'l' + p.livre_id)); };
    const parAuto = (l) => autoDe(l).some((a) => a.promotion_id === pid);
    const dossierCoche = (t) => { let x = t, n = 0; while (x && n++ < 50) { if (coches.has('t' + x.id)) return x; x = x.parent_id ? T.get(x.parent_id) : null; } return null; };
    const boite = h('div', { class: 'choix-dossier arbre-pdf choix-eleves' });
    const compte = h('p', { class: 'compte-eleves' });
    const dessinerArbre = () => {
      const ligneL = (l, prof) => {
        const auto = parAuto(l), viaDossier = l.theme_id ? dossierCoche(T.get(l.theme_id)) : null, bloque = auto || !!viaDossier;
        return h('label', { class: 'option' + (bloque ? ' herite' : ''), style: { paddingLeft: 8 + prof * 18 + 'px' } },
          h('input', { type: 'checkbox', disabled: bloque, checked: bloque || coches.has('l' + l.id), onchange: (e) => { e.target.checked ? coches.add('l' + l.id) : coches.delete('l' + l.id); majCompte(); } }),
          E.iconeFiche + ' ', l.titre,
          auto ? h('small', { class: 'marque-auto' }, ' 📌 séquençage') : viaDossier ? h('small', { class: 'gris' }, ' (avec le dossier)') : null);
      };
      const ligneT = (t, prof) => {
        const parent = t.parent_id ? dossierCoche(T.get(t.parent_id)) : null;
        return [h('label', { class: 'option' + (parent ? ' herite' : ''), style: { paddingLeft: 8 + prof * 18 + 'px' } },
          h('input', { type: 'checkbox', disabled: !!parent, checked: !!parent || coches.has('t' + t.id), onchange: (e) => { e.target.checked ? coches.add('t' + t.id) : coches.delete('t' + t.id); dessinerArbre(); } }),
          '📁 ', h('b', {}, t.nom), h('small', { class: 'gris' }, parent ? ' (avec le dossier parent)' : ` (dossier entier, ${total(t.id)} ${E.fiche}(s), y compris ceux ajoutés plus tard)`)),
        ...sousThemes(t.id, moi).flatMap((x) => ligneT(x, prof + 1)), ...livresDe(t.id).map((l) => ligneL(l, prof + 1))];
      };
      vider(boite, sousThemes(null, moi).flatMap((t) => ligneT(t, 0)), livresDe(null, moi).map((l) => ligneL(l, 0)),
        !mesLivres.length ? h('p', { class: 'vide' }, `Aucun ${E.fiche} pour l’instant.`) : null);
      majCompte();
    };
    const majCompte = () => {
      const vis = mesLivres.filter((l) => parAuto(l) || coches.has('l' + l.id) || (l.theme_id && dossierCoche(T.get(l.theme_id)))).length;
      compte.textContent = `👁 ${pluriel(vis, E.fiche + ' visible', E.fiches + ' visibles')} des élèves de cette promotion (dont ${mesLivres.filter(parAuto).length} par le séquençage).`;
    };
    const choixPromo = h('select', { class: 'champ', onchange: () => { pid = Number(choixPromo.value); initial(); dessinerArbre(); } }, promos.map((p) => h('option', { value: p.id, selected: p.id === pid }, 'Promotion ' + p.libelle)));
    initial(); dessinerArbre();
    const ok = await fenetre(`👁 ${E.Fiches} visibles des élèves`, h('div', { class: 'fenetre-choix-eleves' },
      h('p', { class: 'aide' }, `Cochez les ${E.fiches} et les ${E.themes} que les élèves de la promotion voient dans leur espace (« ${E.titre.replace(/^\S+\s+/, '')} »). Ceux marqués 📌 sont mobilisés dans une séance du séquençage : ils sont visibles automatiquement, sans date. Un ${E.theme} coché rend visible tout son contenu, y compris ce qui y sera ajouté plus tard. Rien n’est modifié sur votre Nuage.`),
      h('div', { class: 'tete-choix-eleves' }, h('label', {}, 'Promotion ', choixPromo), compte),
      h('div', {}, h('div', { class: 'boutons-detail' },
        h('button', { class: 'btn petit', type: 'button', onclick: () => { sousThemes(null, moi).forEach((t) => coches.add('t' + t.id)); livresDe(null, moi).forEach((l) => coches.add('l' + l.id)); dessinerArbre(); } }, 'Tout cocher'),
        h('button', { class: 'btn petit', type: 'button', onclick: () => { coches.clear(); dessinerArbre(); } }, 'Tout décocher')), boite)),
    [{ texte: 'Annuler', valeur: false }, { texte: 'Enregistrer', classe: 'principal', valeur: true }], { large: true });
    if (!ok) return;
    try {
      const actuelles = (C.publications || []).filter((p) => p.promotion_id === pid && p.proprietaire === moi);
      const cleDe = (p) => (p.theme_id ? 't' + p.theme_id : 'l' + p.livre_id);
      const aRetirer = actuelles.filter((p) => (p.livre_id ? L.has(p.livre_id) : T.has(p.theme_id)) && !coches.has(cleDe(p)));
      for (const p of aRetirer) await db.supprimer('publications_eleves', p.id);
      C.publications = C.publications.filter((p) => !aRetirer.includes(p));
      const deja = new Set(C.publications.filter((p) => p.promotion_id === pid).map(cleDe));
      const ajout = [...coches].filter((c) => !deja.has(c)).map((c) => ({ [c[0] === 't' ? 'theme_id' : 'livre_id']: Number(c.slice(1)), promotion_id: pid }));
      if (ajout.length) C.publications.push(...(await db.ajouter('publications_eleves', ajout)));
      toast('Choix enregistré pour la ' + libPromo(pid)); dessiner();
    } catch (e) { erreur(e); }
  }

  // ------------------------------------------------------------------ PDF / impression (liste et sommaires)
  async function dialoguePDF(depuis = null) {
    const racines = vue === 'mes' ? { th: sousThemes(null, moi), li: livresDe(null, moi) }
      : { th: [...T.values()].filter((t) => !aMoi(t) && (!t.parent_id || !T.has(t.parent_id))), li: [...L.values()].filter((l) => !aMoi(l) && (!l.theme_id || !T.has(l.theme_id))) };
    const base = depuis ? { th: [depuis], li: [] } : racines;
    const coches = new Set();
    const toutDe = (t) => [t, ...descendants(t.id)].flatMap((x) => livresDe(x.id)).map((l) => l.id);
    base.th.forEach((t) => toutDe(t).forEach((id) => coches.add(id))); base.li.forEach((l) => coches.add(l.id));
    const boite = h('div', { class: 'choix-dossier arbre-pdf' });
    const dessinerArbre = () => {
      const ligneL = (l, prof) => h('label', { class: 'option', style: { paddingLeft: 8 + prof * 18 + 'px' } }, h('input', { type: 'checkbox', checked: coches.has(l.id), onchange: (e) => { e.target.checked ? coches.add(l.id) : coches.delete(l.id); } }), E.iconeFiche + ' ', l.titre);
      const ligneT = (t, prof) => [h('label', { class: 'option', style: { paddingLeft: 8 + prof * 18 + 'px' } }, h('input', { type: 'checkbox', checked: toutDe(t).length > 0 && toutDe(t).every((id) => coches.has(id)), onchange: (e) => { toutDe(t).forEach((id) => (e.target.checked ? coches.add(id) : coches.delete(id))); dessinerArbre(); } }), '📁 ', h('b', {}, t.nom)),
        ...sousThemes(t.id).flatMap((s) => ligneT(s, prof + 1)), ...livresDe(t.id).map((l) => ligneL(l, prof + 1))];
      vider(boite, base.th.flatMap((t) => ligneT(t, 0)), base.li.map((l) => ligneL(l, 0)));
    };
    dessinerArbre();
    const optSommaire = h('input', { type: 'checkbox', checked: true }), optSavoirs = h('input', { type: 'checkbox', checked: true }), optLiens = h('input', { type: 'checkbox', checked: true });
    const mode = await fenetre('PDF / impression', h('div', { class: 'dialogue-pdf-cours' },
      h('div', { class: 'boutons-detail' },
        h('button', { class: 'btn petit', type: 'button', onclick: () => { base.th.forEach((t) => toutDe(t).forEach((id) => coches.add(id))); base.li.forEach((l) => coches.add(l.id)); dessinerArbre(); } }, 'Tout cocher'),
        h('button', { class: 'btn petit', type: 'button', onclick: () => { coches.clear(); dessinerArbre(); } }, 'Tout décocher')),
      boite,
      h('div', { class: 'options-pdf' }, h('b', {}, 'Contenu : '), h('label', { class: 'case' }, optSommaire, ' sommaires'), h('label', { class: 'case' }, optSavoirs, ' savoirs associés'), h('label', { class: 'case' }, optLiens, ' liens vers les fichiers')),
      h('p', { class: 'aide' }, 'Sans les sommaires, le PDF est une liste sous forme de tableau.')),
    [{ texte: 'Annuler', valeur: null }, { texte: '🖶  Imprimer', valeur: 'imprimer' }, { texte: '⬇  Télécharger le PDF', classe: 'principal', valeur: 'pdf' }], { large: true });
    if (!mode) return;
    const choisis = [];
    const parcourir = (t) => { livresDe(t.id).forEach((l) => { if (coches.has(l.id)) choisis.push(l); }); sousThemes(t.id).forEach(parcourir); };
    base.th.forEach(parcourir); base.li.forEach((l) => { if (coches.has(l.id)) choisis.push(l); });
    if (!choisis.length) { toast('Aucune fiche cochée', 'erreur'); return; }
    envoyerPDF(documentPDF(choisis, { sommaire: optSommaire.checked, savoirs: optSavoirs.checked, liens: optLiens.checked }, depuis ? depuis.nom : ''), mode);
  }
  function documentPDF(liste, opt, titreDoc) {
    const proprios = [...new Set(liste.map((l) => l.proprietaire))];
    const auteur = proprios.length === 1 ? (proprios[0] === moi ? (ctx.enseignants.find((e) => e.profil_id === moi)?.nom || nomCollegue(moi)) : nomCollegue(proprios[0])) : 'Plusieurs enseignants';
    const cheminTexte = (l) => (l.theme_id && T.get(l.theme_id) ? chemin(T.get(l.theme_id)).map((x) => x.nom).join(' › ') : '');
    const nom = E.titre.replace(/^\S+\s+/, '');
    const blocs = [
      { t: 'titre', texte: (titreDoc || nom).toUpperCase(), sous: auteur, couleur: '#1E8F86' },
      { t: 'infos', paires: [['Enseignant', auteur], ['Édité le', new Date().toLocaleDateString('fr-FR')], [E.Fiches, String(liste.length)]] },
    ];
    const lignes = []; let grp = null;
    for (const l of liste) {
      const g = cheminTexte(l) || 'Non classés';
      if (g !== grp) { grp = g; lignes.push({ groupe: g }); }
      const cell = [l.titre || 'Sans titre', [l.auteur, l.annee].filter(Boolean).join(', ')];
      if (!opt.sommaire) cell.push(String((l.sommaire || []).length || '—'));
      if (opt.savoirs) cell.push((l.savoirs || []).join(', '));
      if (opt.liens) cell.push(urlLivre(l));
      lignes.push(cell);
    }
    const colonnes = [{ titre: E.Fiches.replace(/s$/, ''), part: 45, gras: true }, { titre: 'Auteur', part: 16 }];
    if (!opt.sommaire) colonnes.push({ titre: 'Titres', part: 8, centre: true });
    if (opt.savoirs) colonnes.push({ titre: 'Savoirs associés', part: 26 });
    if (opt.liens) colonnes.push({ titre: 'Lien', part: 34 });
    blocs.push({ t: 'table', titre: 'Liste', colonnes, lignes, taille: 8 });
    if (opt.sommaire) {
      let dossier = null;
      for (const l of liste) {
        const g = cheminTexte(l);
        if (g !== dossier) { dossier = g; if (g) blocs.push({ t: 'dossier', texte: g }); }
        blocs.push({ t: 'cours', titre: l.titre || 'Sans titre', lignes: (l.sommaire || []).map((e) => ({ n: e.n || 0, t: e.t + (e.p ? ' (p. ' + e.p + ')' : '') })),
          savoirs: opt.savoirs ? (l.savoirs || []).map((c) => `${c} ${libSavoir(c)}`) : [], lien: opt.liens ? urlLivre(l) : '' });
      }
    }
    return { fichier: nomFichier(`${nom}_${titreDoc || ''}_${auteur}.pdf`), titre: titreDoc || nom, pied: `${nom} · ${auteur} · ${new Date().toLocaleDateString('fr-FR')}`, blocs };
  }

  // ------------------------------------------------------------------ remplir avec une IA (sommaire et savoirs d'un document de Mes cours)
  function configIA(l) {
    const voisins = livresDe(l.theme_id ?? null, moi).filter((x) => x.id !== l.id).map((x) => x.titre);
    const t = l.theme_id ? T.get(l.theme_id) : null;
    const actuel = (l.sommaire || []).map((e) => '  '.repeat(e.n || 0) + e.t).join('\n');
    return {
      titre: l.titre,
      demande: async () => `DOCUMENT À REMPLIR : le sommaire détaillé d’un document pédagogique de l’enseignant et les savoirs associés du référentiel.
Titre : ${l.titre}
${t ? `Dossier : ${chemin(t).map((x) => x.nom).join(' › ')}\n` : ''}${voisins.length ? `Autres documents du même dossier (pour éviter les doublons) : ${voisins.join(' ; ')}\n` : ''}Sommaire actuel : ${actuel ? '\n' + actuel : '(vide)'}
Savoirs associés actuels : ${(l.savoirs || []).join(', ') || '(aucun)'}

TÂCHE : propose un sommaire détaillé et progressif pour ce document (2 ou 3 niveaux de titres, 4 à 8 parties), puis les codes des savoirs associés du référentiel qu’il traite (les plus pertinents seulement).

SAVOIRS ASSOCIÉS DU RÉFÉRENTIEL :
${listeSavoirs(ref)}`,
      format: '=== COURS ===\nSommaire :\n1. …\n- …\n- …\n-- …\n2. …\n- …\n(titres principaux numérotés « 1. », « 2. » ; sous-titres précédés de « - » ; 3e niveau précédé de « -- »)\nSavoirs : …\n=== FIN ===',
      lire: (B) => {
        const b = B.find((x) => x.nom === 'COURS'); if (!b) return null;
        const c = champs(b.corps, { sommaire: ['Sommaire', 'Sommaire détaillé'], savoirs: ['Savoirs', 'Savoirs associés'] });
        const lignes = String(c.sommaire || '').split('\n').filter((x) => x.trim() && !/^\(.*\)$/.test(x.trim()))
          .map((x) => { const m = x.match(/^\s*(-*)\s*/); return { t: x.slice(m[0].length).trim(), p: null, n: Math.min(3, m[1].length) }; });
        const sav = codesDans(c.savoirs, ref.savoirs.map((x) => x.code));
        const items = [];
        if (lignes.length) items.push({ cle: 'sommaire', titre: `Sommaire : ${lignes.length} titre(s)`, detail: resume(lignes.map((x) => x.t).join(' · '), 220) + (actuel ? ' (le document a déjà un sommaire)' : '') });
        if (sav.length) items.push({ cle: 'savoirs', titre: `Savoirs associés : ${sav.join(', ')}`, detail: resume(sav.map(libSavoir).join(' · '), 220) });
        return { items, data: { sommaire: lignes, savoirs: sav } };
      },
      appliquer: async (d, coches, remplacer) => {
        const patch = {};
        if (coches.has('sommaire') && aEcrire(actuel, d.sommaire.length ? 'x' : '', remplacer)) { patch.sommaire = d.sommaire.slice(0, 5000); patch.source = 'ia'; }
        if (coches.has('savoirs') && d.savoirs.length) { const ordre = ref.savoirs.map((x) => x.code); patch.savoirs = [...new Set(remplacer ? d.savoirs : [...(l.savoirs || []), ...d.savoirs])].sort((p, q) => ordre.indexOf(p) - ordre.indexOf(q)); }
        if (!Object.keys(patch).length) return 'Rien à remplir : le sommaire existe déjà (cochez « Remplacer »)';
        await db.modifier('biblio_livres', l.id, patch); Object.assign(l, patch); dessiner();
        return patch.sommaire ? 'Sommaire et savoirs remplis' : 'Savoirs ajoutés (sommaire existant gardé)';
      },
    };
  }

  dessiner();
  if (recherche) { champ.focus(); champ.setSelectionRange(champ.value.length, champ.value.length); }
  verifierNuage();

  // ------------------------------------------------------------------ synchronisation avec Nuage (en arrière-plan, à l'ouverture)
  // tous les fichiers partagés apparaissent (fiches créées automatiquement) ; ceux qui ne sont plus partagés sont masqués
  async function verifierNuage() {
    if (vue !== 'mes') return;
    const lienN = reglage[E.lien];
    const masquees = [...(C.masques?.values() || [])].filter(aMoi);
    const coupe = (reglage.coupes || []).includes(E.cle);
    const dessinerBandeau = () => {
      if (!bandeauNuage.isConnected) return;
      vider(bandeauNuage, coupe ? h('div', { class: 'bandeau-nuage alerte' }, h('span', { class: 'icone-bandeau' }, '⚠'),
        h('div', { class: 'texte-bandeau' }, h('b', {}, `Le lien de partage de votre dossier « ${E.nomDossierNuage} » ne fonctionne plus`),
          h('small', {}, `${pluriel(masquees.length, E.fiche + ' masqué', E.fiches + ' masqués')} sur le site et pour les élèves, jusqu’à ce que le partage fonctionne à nouveau.`)),
        h('button', { class: 'btn petit principal', type: 'button', onclick: () => reglagesPuisMaj() }, '⚙ Réglages Nuage'),
        masquees.length ? h('button', { class: 'btn petit danger', type: 'button', title: 'Supprimer définitivement du site toutes les fiches et tous les dossiers de cet espace', onclick: supprimerEspaceCoupe }, '🗑 Tout supprimer du site') : null)
        : null);
    };
    // lien de partage supprimé volontairement : on peut retirer définitivement toutes les fiches de l'espace
    async function supprimerEspaceCoupe() {
      const mesT = [...T.values()].filter(aMoi);
      if (!(await confirmer('Tout supprimer du site', `Supprimer définitivement ${pluriel(masquees.length, E.fiche, E.fiches)} et ${pluriel(mesT.length, E.theme, E.themes)} de « ${E.titre} » ? Leurs sommaires, savoirs, partages et publications aux élèves sont perdus. (Si vous partagez à nouveau le dossier plus tard, les fiches seront recréées automatiquement, sans ces informations.)`, 'Tout supprimer'))) return;
      try {
        for (const l of masquees) await db.supprimer('biblio_livres', l.id);
        const prof = (t) => chemin(t).length;
        for (const t of mesT.sort((a, b) => prof(b) - prof(a))) if (T.has(t.id)) { await db.supprimer('biblio_themes', t.id); [t, ...descendants(t.id)].forEach((x) => T.delete(x.id)); }
        toast('Espace vidé'); oublierEspaces(); recharger();
      } catch (e) { erreur(e); }
    }
    dessinerBandeau();
    if (!analyserLien(lienN)) return;
    let change = false;
    // d'abord l'état du partage (Nuage relu), puis la synchronisation des fiches avec la liste qui vient d'être lue
    try { if (await verifierPartagesNuage(moi, { espaces: [E.cle], force: true })) change = true; } catch { /* Nuage injoignable : on réessaiera */ }
    // une seule synchronisation automatique à la fois (sinon deux pages ouvertes coup sur coup créaient les mêmes fiches 2 ou 3 fois)
    if (synchroEnCours.has(E.cle)) return;
    synchroEnCours.add(E.cle);
    try { if (await mettreAJour({ auto: true })) change = true; } catch { /* idem */ } finally { synchroEnCours.delete(E.cle); }
    if (change && bandeauNuage.isConnected) { oublierEspaces(); recharger(); return; }
    completerCouvertures();
  }
  // image de la 1re page (PDF) ou de l'image elle-même : ajoutée en arrière-plan aux fiches qui n'en ont pas encore
  // (fiches créées automatiquement depuis Nuage), quelques-unes à chaque ouverture, pour que toutes se présentent pareil
  async function completerCouvertures() {
    const lienN = reglage[E.lien];
    if (vue !== 'mes' || !analyserLien(lienN)) return;
    const CLE = 'pilotage-scbh-couv-essayees';
    let essayees; try { essayees = new Set(JSON.parse(sessionStorage.getItem(CLE) || '[]')); } catch { essayees = new Set(); }
    const IMG = /\.(jpe?g|png|webp|gif)$/i;
    const OFFICE = /\.(docx|pptx|xlsx|odt|odp|ods)$/i;
    const aFaire = mesFiches().filter((l) => !l.vignette && l.chemin && (/\.pdf$/i.test(l.chemin) || IMG.test(l.chemin) || OFFICE.test(l.chemin)) && !essayees.has(l.id)).slice(0, 8);
    if (!aFaire.length) return;
    let n = 0;
    for (const l of aFaire) {
      if (!bandeauNuage.isConnected) break;
      essayees.add(l.id); try { sessionStorage.setItem(CLE, JSON.stringify([...essayees])); } catch { /* sans stockage */ }
      try {
        const f = await nuageFichier(lienN, l.chemin);
        if (f.size > 80 * 1024 * 1024) continue;
        let v = {};
        if (IMG.test(l.chemin)) v.vignette = await reduireImage(f, 320, 0.75);
        else if (OFFICE.test(l.chemin)) {
          // Word, PowerPoint… : miniature enregistrée dans le fichier (docProps/thumbnail ou Thumbnails/thumbnail), s'il y en a une
          const P = await import('../pdf.js?v=20261113'); await P.chargerOutils();
          const zip = await window.JSZip.loadAsync(await f.arrayBuffer());
          const m = zip.file(/^(docProps\/thumbnail\.(jpe?g|png)|Thumbnails\/thumbnail\.png)$/i)[0];
          if (m) v.vignette = await reduireImage(new Blob([await m.async('uint8array')]), 320, 0.75);
        } else {
          const info = await lirePdf(f);
          v = { vignette: info.vignette || '' };
          if (!l.pages && info.pages) v.pages = info.pages;
          if (!(l.sommaire || []).length && (info.sommaire || []).length) { v.sommaire = info.sommaire; v.source = info.source; }
        }
        if (!v.vignette) continue;
        await db.modifier('biblio_livres', l.id, v); Object.assign(l, v); n++;
        // la carte affichée prend sa couverture sans recharger la page
        document.querySelectorAll(`a.lien-couv[href="${lienL(l)}"]`).forEach((a) => vider(a, couverture(l)));
      } catch { /* fichier illisible : on n'insiste pas pendant cette session */ }
    }
    if (n) oublierEspaces();
  }

}
