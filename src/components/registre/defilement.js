// Défilement des listes longues : le formulaire ouvert est amené à l'écran, puis, à sa fermeture,
// la ligne modifiée est retrouvée et brièvement surlignée.
// Le défilement est animé avec une durée fixe : remonter de 1 000 lignes prend le même temps que de
// 10 (un défilement « smooth » du navigateur dure plusieurs secondes sur de grandes distances).

const DUREE = 450; // ms
let animation = null;

const mouvementReduit = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const adoucir = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2); // accélère puis ralentit

/** Fait défiler la page jusqu'à la position verticale cible, en animation de durée fixe */
function defilerVers(cible) {
  if (animation) cancelAnimationFrame(animation);
  const max = document.documentElement.scrollHeight - globalThis.innerHeight;
  const arrivee = Math.max(0, Math.min(cible, max));
  const depart = globalThis.scrollY;
  if (mouvementReduit() || Math.abs(arrivee - depart) < 2) {
    globalThis.scrollTo(0, arrivee);
    return;
  }
  const debut = performance.now();
  const pas = (instant) => {
    const t = Math.min(1, (instant - debut) / DUREE);
    globalThis.scrollTo(0, depart + (arrivee - depart) * adoucir(t));
    animation = t < 1 ? requestAnimationFrame(pas) : null;
  };
  animation = requestAnimationFrame(pas);
}

const hauteurEntete = () => Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue('--entete'), 10) || 80;

/** Amène le formulaire sous l'en-tête fixe et place le curseur dans son premier champ modifiable */
export function amenerAuFormulaire(el) {
  if (!el) return;
  defilerVers(globalThis.scrollY + el.getBoundingClientRect().top - hauteurEntete() - 16);
  el.querySelector('input:not([disabled]), select:not([disabled]), textarea:not([disabled])')?.focus({ preventScroll: true });
}

/** Ramène l'écran sur une ligne du tableau (attribut data-ligne) et la surligne deux secondes */
export function montrerLigne(cle) {
  if (!cle) return;
  const ligne = [...document.querySelectorAll('[data-ligne]')].find((el) => el.dataset.ligne === cle);
  if (!ligne) return;
  const r = ligne.getBoundingClientRect();
  defilerVers(globalThis.scrollY + r.top - (globalThis.innerHeight - r.height) / 2);
  ligne.classList.add('ligne-retrouvee');
  setTimeout(() => ligne.classList.remove('ligne-retrouvee'), 2000);
}
