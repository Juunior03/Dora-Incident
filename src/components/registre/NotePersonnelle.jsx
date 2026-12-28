// Note personnelle sur une ligne du registre : visible par son seul auteur, hors registre.
// Discrète : un lien en bas du formulaire, la note s'enregistre seule pendant la saisie.
import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { enregistrerNote } from './donnees';

const DELAI = 700; // ms sans frappe avant l'enregistrement

export default function NotePersonnelle({ annee, section, ligne, texte, onChange }) {
  const [ouverte, setOuverte] = useState(Boolean(texte));
  const [valeur, setValeur] = useState(texte ?? '');
  const [etat, setEtat] = useState(''); // '' | enregistrement | enregistree | erreur
  const minuterie = useRef(null);
  const derniere = useRef(texte ?? '');

  const enregistrer = async (v) => {
    clearTimeout(minuterie.current);
    if (v === derniere.current) return;
    setEtat('enregistrement');
    const { error } = await enregistrerNote(annee, section, ligne, v);
    if (error) {
      setEtat('erreur');
      return;
    }
    derniere.current = v;
    setEtat('enregistree');
    onChange(v.trim() ? v : null);
  };
  useEffect(() => () => clearTimeout(minuterie.current), []);

  if (!ouverte) {
    return (
      <button type="button" onClick={() => setOuverte(true)}
        className="mt-4 text-xs text-gray-500 dark:text-gray-400 hover:text-indigo-700 dark:hover:text-indigo-300">
        ＋ Note personnelle <span className="opacity-70">— visible par vous seul</span>
      </button>
    );
  }

  return (
    <div data-note-personnelle className="mt-4 p-3 rounded-lg transition-shadow scroll-mt-[calc(var(--entete)+1rem)] bg-amber-50/70 dark:bg-amber-900/15 border border-amber-200/70 dark:border-amber-800/40">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label htmlFor={`note-${section}-${ligne}`} className="text-xs font-medium text-amber-900 dark:text-amber-200">
          🔒 Note personnelle <span className="font-normal opacity-70">— visible par vous seul, non transmise à l&apos;ACPR</span>
        </label>
        <span className="text-xs opacity-60" aria-live="polite">
          {etat === 'enregistrement' && 'Enregistrement…'}
          {etat === 'enregistree' && (valeur.trim() ? 'Enregistrée' : 'Supprimée')}
          {etat === 'erreur' && <span className="text-red-700 dark:text-red-300 opacity-100">Non enregistrée</span>}
        </span>
      </div>
      <textarea id={`note-${section}-${ligne}`} value={valeur} rows={2} maxLength={4000}
        onChange={(e) => {
          const v = e.target.value;
          setValeur(v);
          setEtat('');
          clearTimeout(minuterie.current);
          minuterie.current = setTimeout(() => enregistrer(v), DELAI);
        }}
        onBlur={() => enregistrer(valeur)}
        placeholder="Ex. : relancer le prestataire pour l'avenant, vérifier la date de fin…"
        className="w-full p-2 rounded-md text-sm bg-white/80 dark:bg-gray-900/40 border border-amber-200 dark:border-amber-800/60 focus:outline-none focus:ring-2 focus:ring-amber-400" />
    </div>
  );
}

NotePersonnelle.propTypes = {
  annee: PropTypes.number.isRequired,
  section: PropTypes.string.isRequired,
  ligne: PropTypes.string.isRequired,
  texte: PropTypes.string,
  onChange: PropTypes.func.isRequired,
};
