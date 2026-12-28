// Recherche dans tout le registre d'une année : tous les tableaux, sur les valeurs affichées (libellés des
// listes, noms des prestataires, entités, fonctions liés). Un résultat ouvre directement la ligne.
import { useEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { SECTIONS } from './registreConfig';
import { chargerTout, filtrerParRecherche, normaliser } from './donnees';
import { libelleValeur } from './formulaire';

const PAR_TABLEAU = 5;
const MIN_CARACTERES = 2;

// Lignes de tous les tableaux, avec leurs textes affichés
async function indexer(annee) {
  const tables = [...new Set(SECTIONS.map((s) => s.table))];
  const resultats = await Promise.all(tables.map((t) => chargerTout(t, annee)));
  const donnees = Object.fromEntries(tables.map((t, i) => [t, resultats[i].data || []]));
  return SECTIONS.flatMap((section) => (donnees[section.table] || []).map((ligne) => {
    const champs = section.fields.map((f) => ({
      libelle: f.label,
      texte: libelleValeur(f, ligne[f.name], f.type === 'fk' ? donnees[f.fk.table] : []),
      brut: ligne[f.name],
    })).filter((c) => c.texte !== '—');
    const titre = section.fields.filter((f) => f.list).slice(0, 3)
      .map((f) => libelleValeur(f, ligne[f.name], f.type === 'fk' ? donnees[f.fk.table] : []))
      .filter((v) => v !== '—').join(' · ');
    return { section, cle: section.pk.map((c) => ligne[c]).join('|'), titre, champs };
  }));
}

// Champ de la ligne où l'un des mots cherchés apparaît
const champTrouve = (ligne, mots) => ligne.champs.find((c) => {
  const contenu = normaliser(`${c.texte} ${c.brut}`);
  return mots.some((m) => contenu.includes(m));
});

export default function RechercheRegistre({ annee, onOuvrirLigne, onOuvrirTableau }) {
  const [texte, setTexte] = useState('');
  const [index, setIndex] = useState(null); // null = pas encore chargé
  const [chargement, setChargement] = useState(false);
  const [ouvert, setOuvert] = useState(false);
  const zone = useRef(null);

  // Index rechargé à chaque mise au point du champ : il reflète les dernières modifications
  const charger = async () => {
    setChargement(true);
    try {
      setIndex(await indexer(annee));
    } finally {
      setChargement(false);
    }
  };
  useEffect(() => {
    const fermer = (e) => { if (zone.current && !zone.current.contains(e.target)) setOuvert(false); };
    document.addEventListener('mousedown', fermer);
    return () => document.removeEventListener('mousedown', fermer);
  }, []);

  const actif = normaliser(texte).trim().length >= MIN_CARACTERES;
  const groupes = useMemo(() => {
    if (!actif || !index) return [];
    const trouvees = filtrerParRecherche(index, texte, (l) => l.champs.flatMap((c) => [c.texte, c.brut]));
    const mots = normaliser(texte).split(/\s+/).filter(Boolean);
    return SECTIONS.map((section) => {
      const lignes = trouvees.filter((l) => l.section === section).map((l) => ({
        ...l,
        // Champ où le texte a été trouvé, à afficher sous le titre de la ligne
        champ: champTrouve(l, mots),
      }));
      return { section, lignes };
    }).filter((g) => g.lignes.length);
  }, [actif, index, texte]);
  const total = groupes.reduce((n, g) => n + g.lignes.length, 0);

  const choisirLigne = (section, cle) => { setOuvert(false); onOuvrirLigne(section.key, cle); };
  const choisirTableau = (section) => { setOuvert(false); onOuvrirTableau(section.key, texte.trim()); };

  return (
    <div ref={zone} className="relative ml-auto w-full sm:w-96">
      <input type="search" value={texte} placeholder="Rechercher dans tout le registre…" aria-label="Rechercher dans tout le registre"
        onFocus={() => { setOuvert(true); charger().catch(() => setIndex([])); }}
        onChange={(e) => { setTexte(e.target.value); setOuvert(true); }}
        onKeyDown={(e) => { if (e.key === 'Escape') setOuvert(false); }}
        className="w-full px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm" />
      {ouvert && actif && (
        <div role="listbox" aria-label="Résultats de la recherche"
          className="defilement-discret absolute right-0 z-30 mt-2 w-[32rem] max-w-[90vw] max-h-[70vh] overflow-y-auto rounded-xl border dark:border-gray-700 bg-white dark:bg-gray-900 shadow-xl p-2">
          {(chargement && !index) && <p className="p-3 text-sm opacity-70">Recherche dans le registre…</p>}
          {index && total === 0 && <p className="p-3 text-sm opacity-70">Aucun résultat pour « {texte.trim()} » dans le registre {annee}.</p>}
          {total > 0 && <p className="px-3 pt-1 pb-2 text-xs opacity-60">{total} résultat{total > 1 ? 's' : ''} dans {groupes.length} tableau{groupes.length > 1 ? 'x' : ''}</p>}
          {groupes.map(({ section, lignes }) => (
            <div key={section.key} className="mb-2">
              <p className="px-3 py-1 text-xs font-semibold uppercase tracking-wide opacity-60">
                {section.title} <span className="font-normal normal-case">· {lignes.length}</span>
              </p>
              {lignes.slice(0, PAR_TABLEAU).map((l) => (
                <button key={l.cle} type="button" role="option" aria-selected="false" onClick={() => choisirLigne(section, l.cle)}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-indigo-50 dark:hover:bg-indigo-900/30 text-sm">
                  <span className="block font-medium">{l.titre || l.cle}</span>
                  {l.champ && <span className="block text-xs opacity-70 truncate">{l.champ.libelle} : {l.champ.texte}</span>}
                </button>
              ))}
              {lignes.length > PAR_TABLEAU && (
                <button type="button" onClick={() => choisirTableau(section)}
                  className="px-3 py-1 text-xs text-indigo-700 dark:text-indigo-300 hover:underline">
                  Voir les {lignes.length} résultats dans « {section.title} » →
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

RechercheRegistre.propTypes = {
  annee: PropTypes.number.isRequired,
  onOuvrirLigne: PropTypes.func.isRequired,
  onOuvrirTableau: PropTypes.func.isRequired,
};
