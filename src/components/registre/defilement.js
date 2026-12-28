// Défilement des listes longues : le formulaire ouvert est amené à l'écran, puis, à sa fermeture,
// la ligne modifiée est retrouvée et brièvement surlignée.

/** Amène le formulaire sous l'en-tête fixe et place le curseur dans son premier champ modifiable */
export function amenerAuFormulaire(el) {
  if (!el) return;
  el.scrollIntoView({ block: 'start' }); // saut immédiat : un défilement progressif serait long sur 1 000 lignes
  el.querySelector('input:not([disabled]), select:not([disabled]), textarea:not([disabled])')?.focus({ preventScroll: true });
}

/** Ramène l'écran sur une ligne du tableau (attribut data-ligne) et la surligne deux secondes */
export function montrerLigne(cle) {
  if (!cle) return;
  const ligne = [...document.querySelectorAll('[data-ligne]')].find((el) => el.dataset.ligne === cle);
  if (!ligne) return;
  ligne.scrollIntoView({ block: 'center' });
  ligne.classList.add('ligne-retrouvee');
  setTimeout(() => ligne.classList.remove('ligne-retrouvee'), 2000);
}
