import React, { createContext, useContext, useState, useEffect } from 'react';
import axios from 'axios';
import { NotificationManager } from 'react-notifications';

const AuthContext = createContext();

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(localStorage.getItem('token'));
  const [loading, setLoading] = useState(true);

  // Configure axios defaults
  axios.defaults.baseURL = process.env.REACT_APP_API_URL || 'http://localhost:4000';

  useEffect(() => {
    if (token) {
      axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
      localStorage.setItem('token', token);
      fetchCurrentUser();
    } else {
      delete axios.defaults.headers.common['Authorization'];
      localStorage.removeItem('token');
      setUser(null);
      setLoading(false);
    }
  }, [token]);

  const fetchCurrentUser = async () => {
    try {
      setLoading(true);
      const { data } = await axios.get('/crm/users/current');
      setUser(data);
    } catch (error) {
      console.error('Failed to fetch user:', error);
      setToken(null);
    } finally {
      setLoading(false);
    }
  };

  const login = async (email, password) => {
    try {
      const { data } = await axios.post('/auth/login', { email, password });
      if (data.accessToken) {
        setToken(data.accessToken);
        return true;
      }
    } catch (error) {
      const msg = error.response?.data?.message || 'Login failed';
      NotificationManager.error(msg);
      return false;
    }
  };

  const register = async (companyName, ownerName, email, password) => {
    try {
      const { data } = await axios.post('/auth/register', {
        companyName,
        ownerName,
        email,
        password,
      });
      if (data.accessToken) {
        setToken(data.accessToken);
        return true;
      }
    } catch (error) {
      const msg = error.response?.data?.message || 'Registration failed';
      NotificationManager.error(msg);
      return false;
    }
  };

  const logout = () => {
    setToken(null);
  };

  const value = {
    user,
    token,
    loading,
    login,
    register,
    logout,
  };

  return <AuthContext.Provider value={value}>{!loading && children}</AuthContext.Provider>;
}
