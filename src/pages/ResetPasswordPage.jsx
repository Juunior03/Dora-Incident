// src/pages/ResetPasswordPage.jsx
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../supabaseClient'; // Ajuste le chemin si besoin
import { FaLock } from 'react-icons/fa';
import Logo from '../components/Logo.jsx';
import { messageAuth } from '../utils/messagesAuth';

const ResetPasswordPage = () => {
  const [newPassword, setNewPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    // Vérifier si l'utilisateur arrive bien avec un "recovery token"
    // (Supabase gère l'extraction du token depuis l'URL automatiquement)
    const checkUser = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
         setError("Lien invalide ou expiré. Veuillez demander une nouvelle réinitialisation.");
      }
    };
    checkUser().catch(() => {
      setError("Lien invalide ou expiré. Veuillez demander une nouvelle réinitialisation.");
    });
  }, []);

  const handlePasswordReset = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setLoading(true);

    // 1. Même politique que ChangePassword
    const isPasswordValid =
      newPassword.length >= 15 &&
      /[A-Z]/.test(newPassword) &&
      /[a-z]/.test(newPassword) &&
      /\d/.test(newPassword) &&
      /[@$!%*?&_-]/.test(newPassword);
    if (!isPasswordValid) {
        setError("Le mot de passe doit contenir au moins 15 caractères, une majuscule, une minuscule, un chiffre et un caractère spécial (@$!%*?&_-).");
        setLoading(false);
        return;
    }

    // 2. Appel à Supabase pour mettre à jour le mot de passe
    const { error } = await supabase.auth.updateUser({
      password: newPassword
    });

    if (error) {
      setError(messageAuth(error));
    } else {
      setMessage("Votre mot de passe a été mis à jour. Redirection vers la connexion…");
      // Redirection vers la page de login après 3 secondes
      setTimeout(() => navigate('/login'), 3000);
    }
    setLoading(false);
  };

  return (
    <div className="login-container">
      <div className="login-card">
        <Logo surFondSombre className="h-24 w-auto mx-auto mb-6" />
        <h1 className="login-title">Nouveau mot de passe</h1>

        {error && <div className="error-message" style={{color: 'red'}}>{error}</div>}
        {message && <div className="success-message" style={{color: 'green'}}>{message}</div>}

        <form className="login-form" onSubmit={handlePasswordReset}>
          <div className="form-group">
            <FaLock className="input-icon" />
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="pl-10 p-2 w-full rounded-full bg-gray-800 text-gray-200 border border-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              placeholder="Nouveau mot de passe"
              aria-label="Nouveau mot de passe"
              autoComplete="new-password"
              required
            />
          </div>
          <button type="submit" className="login-button" disabled={loading}>
            {loading ? 'Mise à jour…' : 'Confirmer'}
          </button>
        </form>
      </div>
    </div>
  );
};

export default ResetPasswordPage;