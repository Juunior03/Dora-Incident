// Export du registre d'information en classeur Excel (.xlsx), en deux formats :
//   - « lisible » : une feuille par onglet de l'application, libellés français et valeurs telles qu'affichées ;
//   - « EBA » : une feuille par modèle B_01.01 … B_99.01, colonnes et codes de la remise ACPR
//     (mêmes données que le paquet plain-csv), relisible par l'import Excel de l'application.
// Le classeur est écrit directement (Office Open XML) et compressé avec fflate, déjà utilisé pour l'export ACPR.
import { strToU8, zipSync } from 'fflate';
import { SECTIONS } from './registreConfig';
import { COLONNES, MODELES, construireTableaux } from './paquetEba';
import { TABLES_REGISTRE } from './tablesRegistre';

export const TITRES_MODELES = {
  'B_01.01': 'Entité tenant le registre', 'B_01.02': 'Entités du périmètre', 'B_01.03': 'Succursales',
  'B_02.01': 'Contrats', 'B_02.02': 'Services contractés', 'B_02.03': 'Accords intra-groupe',
  'B_03.01': 'Signataires (réception)', 'B_03.02': 'Prestataires signataires (déduit)',
  'B_03.03': 'Signataires (fourniture intra-groupe)', 'B_04.01': 'Entités utilisatrices (déduit)',
  'B_05.01': 'Prestataires TIC', 'B_05.02': 'Sous-traitance', 'B_06.01': 'Fonctions',
  'B_07.01': 'Évaluations des services', 'B_99.01': 'Définitions internes',
};

// ---------------------------------------------------------------------------
// Contenu des feuilles
// ---------------------------------------------------------------------------
const vide = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);

// Valeur affichée, selon le type du champ (valeur non vide)
const LISIBLE_PAR_TYPE = {
  fk: (field, valeur, index) => {
    const liee = index.get(field.name)?.get(valeur);
    return liee ? field.fk.label(liee) : String(valeur);
  },
  select: (field, valeur) => {
    const options = field.groups ? field.groups.flatMap((g) => g.options) : field.options || [];
    return options.find((o) => o.value === valeur)?.label ?? String(valeur);
  },
  bool: (field, valeur) => (valeur ? 'Oui' : 'Non'),
  boolRequired: (field, valeur) => (valeur ? 'Oui' : 'Non'),
  // Nombre, ou texte tel quel s'il ne se lit pas comme un nombre
  number: (field, valeur) => (typeof valeur === 'number' || Number.isFinite(Number(valeur)) ? Number(valeur) : String(valeur)),
  date: (field, valeur) => (/^\d{4}-\d{2}-\d{2}$/.test(String(valeur)) ? { date: String(valeur) } : String(valeur)),
};

function valeurLisible(field, valeur, index) {
  if (vide(valeur)) return null;
  const lisible = Object.hasOwn(LISIBLE_PAR_TYPE, field.type) ? LISIBLE_PAR_TYPE[field.type] : null;
  if (lisible) return lisible(field, valeur, index);
  return Array.isArray(valeur) ? valeur.join(', ') : String(valeur);
}

// Noms d'onglets Excel limités à 31 caractères : formes courtes des titres trop longs
const NOMS_COURTS = {
  teneur: 'B_01.01 Teneur du registre',
  evaluations: 'B_07.01 Évaluations',
  signataires_reception: 'B_03.01 Signataires réception',
  signataires_fourniture: 'B_03.03 Signataires fourniture',
};

// Onglets de l'application proposés à l'export lisible, avec leur nombre de lignes
export function ongletsLisibles(donnees) {
  const parTable = Object.fromEntries(Object.entries(TABLES_REGISTRE).map(([cle, table]) => [table, donnees[cle] ?? []]));
  return SECTIONS.map((s) => ({ cle: s.key, code: s.code, titre: s.title, lignes: parTable[s.table]?.length ?? 0 }));
}

export function feuillesLisibles(donnees, cles) {
  const parTable = Object.fromEntries(Object.entries(TABLES_REGISTRE).map(([cle, table]) => [table, donnees[cle] ?? []]));
  return SECTIONS.filter((s) => cles.includes(s.key)).map((s) => {
    // Index des lignes liées (prestataire, contrat, entité…) pour afficher leur libellé
    const index = new Map(s.fields.filter((f) => f.type === 'fk')
      .map((f) => [f.name, new Map((parTable[f.fk.table] ?? []).map((r) => [r[f.fk.value], r]))]));
    return {
      nom: NOMS_COURTS[s.key] ?? `${s.code} ${s.title}`,
      entetes: [
        s.fields.map((f) => ({ texte: f.label, style: 'entete' })),
        s.fields.map((f) => ({ texte: f.code, style: 'code' })),
      ],
      lignes: (parTable[s.table] ?? []).map((r) => s.fields.map((f) => valeurLisible(f, r[f.name], index))),
    };
  });
}

// Modèles EBA proposés à l'export, avec leur nombre de lignes
export function modelesEba(tableaux) {
  return MODELES.map((m) => ({ cle: m, code: m, titre: TITRES_MODELES[m], lignes: tableaux[m]?.length ?? 0 }));
}

// Valeur d'une cellule EBA : vide, nombre, ou texte tel que dans la remise
function valeurEba(v) {
  if (vide(v)) return null;
  return typeof v === 'number' ? v : String(v);
}

export function feuillesEba(tableaux, modeles) {
  return MODELES.filter((m) => modeles.includes(m)).map((m) => ({
    nom: m.toLowerCase(), // nom des onglets du modèle maître EBA (b_01.01 …), reconnu par l'import
    entetes: [COLONNES[m].map((c) => ({ texte: `c${c}`, style: 'entete' }))],
    lignes: (tableaux[m] ?? []).map((l) => COLONNES[m].map((c) => valeurEba(l[c]))),
  }));
}

export const tableauxEba = (donnees, dateCommunication) => construireTableaux(donnees, { dateCommunication });

// ---------------------------------------------------------------------------
// Écriture du classeur (SpreadsheetML minimal : chaînes en ligne, nombres, dates)
// ---------------------------------------------------------------------------
const STYLES = { normal: 0, entete: 1, code: 2, date: 3 };

// Caractères de contrôle interdits en XML 1.0 (tabulation et retours à la ligne conservés)
// eslint-disable-next-line no-control-regex
const CARACTERES_INTERDITS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const xml = (s) => String(s)
  .replace(CARACTERES_INTERDITS, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function lettres(n) {
  let s = '';
  for (let k = n + 1; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCodePoint(65 + ((k - 1) % 26)) + s;
  return s;
}

// Date ISO -> numéro de série Excel (calendrier 1900)
const serie = (iso) => {
  const [a, m, j] = iso.split('-').map(Number);
  return (Date.UTC(a, m - 1, j) - Date.UTC(1899, 11, 30)) / 86400000;
};

function cellule(valeur, ref) {
  if (valeur === null || valeur === undefined) return '';
  if (typeof valeur === 'number') return Number.isFinite(valeur) ? `<c r="${ref}"><v>${valeur}</v></c>` : '';
  if (valeur.date) {
    const n = serie(valeur.date);
    return Number.isFinite(n) && n > 0 ? `<c r="${ref}" s="${STYLES.date}"><v>${n}</v></c>` : cellule(valeur.date, ref);
  }
  const texte = typeof valeur === 'string' ? valeur : valeur.texte;
  const style = typeof valeur === 'string' ? 0 : STYLES[valeur.style] ?? 0;
  const attributStyle = style ? ` s="${style}"` : '';
  return `<c r="${ref}" t="inlineStr"${attributStyle}><is><t xml:space="preserve">${xml(String(texte).slice(0, 32767))}</t></is></c>`;
}

const longueur = (v) => {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return String(v).length;
  if (v.date) return 10;
  return String(typeof v === 'string' ? v : v.texte).length;
};

function feuilleXml({ entetes, lignes }) {
  const toutes = [...entetes, ...lignes];
  const nbCol = Math.max(1, ...toutes.map((l) => l.length));
  const largeurs = Array.from({ length: nbCol }, (_, j) => {
    const max = Math.max(...toutes.slice(0, 500).map((l) => longueur(l[j])));
    return Math.min(60, Math.max(10, Math.ceil(max * 1.1) + 2));
  });
  const ligneXml = (l, i) => {
    const numero = i + 1;
    return `<row r="${numero}">${l.map((v, j) => cellule(v, lettres(j) + numero)).join('')}</row>`;
  };
  const colXml = (w, j) => {
    const n = j + 1;
    return `<col min="${n}" max="${n}" width="${w}" customWidth="1"/>`;
  };
  const fige = entetes.length;
  const filtre = `A${fige}:${lettres(nbCol - 1)}${Math.max(fige, toutes.length)}`;
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${fige}" topLeftCell="A${fige + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`,
    '<sheetFormatPr defaultRowHeight="15"/>',
    `<cols>${largeurs.map((w, j) => colXml(w, j)).join('')}</cols>`,
    `<sheetData>${toutes.map((l, i) => ligneXml(l, i)).join('')}</sheetData>`,
    `<autoFilter ref="${filtre}"/>`,
    '</worksheet>',
  ].join('');
}

// Noms d'onglets Excel : 31 caractères au plus, sans []:*?/\ , uniques
function nomsOnglets(feuilles) {
  const vus = new Set();
  return feuilles.map((f) => {
    const base = f.nom.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Feuille';
    let nom = base;
    let k = 2;
    while (vus.has(nom.toLowerCase())) {
      nom = `${base.slice(0, 31 - String(k).length - 1)} ${k}`;
      k += 1;
    }
    vus.add(nom.toLowerCase());
    return nom;
  });
}

const STYLES_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>',
  '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font>',
  '<font><sz val="9"/><color rgb="FF6B7280"/><name val="Calibri"/></font></fonts>',
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>',
  '<fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/><bgColor indexed="64"/></patternFill></fill></fills>',
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>',
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
  '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>',
  '<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>',
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>',
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
  '</styleSheet>',
].join('');

const ongletXml = (nom, n) => `<sheet name="${xml(nom)}" sheetId="${n}" r:id="rId${n}"/>`;

/** Classeur .xlsx à partir de feuilles { nom, entetes: [[…]], lignes: [[…]] } -> Uint8Array */
export function classeurXlsx(feuilles) {
  const noms = nomsOnglets(feuilles);
  const fichiers = {
    '[Content_Types].xml': [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
      ...feuilles.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`),
      '</Types>',
    ].join(''),
    '_rels/.rels': [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
      '</Relationships>',
    ].join(''),
    'xl/workbook.xml': [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
      `<sheets>${noms.map((n, i) => ongletXml(n, i + 1)).join('')}</sheets>`,
      '</workbook>',
    ].join(''),
    'xl/_rels/workbook.xml.rels': [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      ...feuilles.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`),
      `<Relationship Id="rId${feuilles.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
      '</Relationships>',
    ].join(''),
    'xl/styles.xml': STYLES_XML,
  };
  feuilles.forEach((f, i) => { fichiers[`xl/worksheets/sheet${i + 1}.xml`] = feuilleXml(f); });
  return zipSync(Object.fromEntries(Object.entries(fichiers).map(([k, v]) => [k, strToU8(v)])), { level: 6 });
}
