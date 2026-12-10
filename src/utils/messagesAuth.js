// Messages du service d'authentification (Supabase Auth, en anglais) traduits pour les pages de
// connexion et de mot de passe. Le message d'origine reste dans la console du navigateur.
const TRADUCTIONS = [
  [/invalid login credentials/i, 'Adresse e-mail ou mot de passe incorrect.'],
  [/email not confirmed/i, 'Votre adresse e-mail n\'a pas encore été confirmée. Utilisez le lien reçu par e-mail.'],
  [/should be different from the old password/i, 'Le nouveau mot de passe doit être différent de l\'ancien.'],
  [/password should be at least|weak password/i, 'Ce mot de passe est trop faible.'],
  [/for security purposes|rate limit|too many requests/i, 'Trop de tentatives. Patientez quelques instants puis réessayez.'],
  [/auth session missing|invalid.*token|token.*expired|otp.*expired/i, 'Lien invalide ou expiré. Demandez un nouveau lien de réinitialisation.'],
  [/failed to fetch|networkerror|load failed/i, 'Le serveur est injoignable. Vérifiez votre connexion puis réessayez.'],
];

export function messageAuth(erreur) {
  const texte = String(erreur?.message ?? erreur ?? '');
  console.error('Authentification :', texte);
  return TRADUCTIONS.find(([motif]) => motif.test(texte))?.[1]
    ?? 'L\'opération n\'a pas pu aboutir. Réessayez ou contactez l\'équipe SSI.';
}
