import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import {AuthProvider} from './auth/AuthContext.jsx';
import {ToastProvider} from './components/Toast.jsx';
import App from './App.jsx';
import './styles.css';
createRoot(document.getElementById('reservation-root')).render(<React.StrictMode><BrowserRouter><ToastProvider><AuthProvider><App/></AuthProvider></ToastProvider></BrowserRouter></React.StrictMode>);
