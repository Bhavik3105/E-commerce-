'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { apiBase } from '@/lib/api';

const storageKey = 'jummip-account-token';

export interface SavedAddress {
  id: string;
  label: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
}

export interface AccountCustomer {
  id: string;
  name: string;
  email: string;
  phone: string;
  addresses: SavedAddress[];
}

export interface AddressInput {
  label?: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  pincode: string;
  isDefault?: boolean;
}

interface AccountContextValue {
  ready: boolean;
  customer: AccountCustomer | null;
  token: string | null;
  login: (email: string, password: string) => Promise<string | null>;
  register: (input: { name: string; email: string; phone: string; password: string }) => Promise<string | null>;
  resetPassword: (token: string, password: string) => Promise<string | null>;
  updateProfile: (input: { name: string; phone: string }) => Promise<string | null>;
  saveAddress: (input: AddressInput, id?: string) => Promise<string | null>;
  deleteAddress: (id: string) => Promise<string | null>;
  logout: () => void;
}

const AccountContext = createContext<AccountContextValue | null>(null);

function normalizeCustomer(data: AccountCustomer): AccountCustomer {
  return { ...data, addresses: data.addresses ?? [] };
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as { message?: string };
  return body.message || 'Something went wrong. Please try again.';
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [customer, setCustomer] = useState<AccountCustomer | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem(storageKey);
    if (!saved) {
      setReady(true);
      return;
    }
    let active = true;
    fetch(`${apiBase()}/api/account/me`, {
      headers: { Authorization: `Bearer ${saved}` },
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) return null;
        const body = (await response.json()) as { data?: AccountCustomer };
        return body.data ? normalizeCustomer(body.data) : null;
      })
      .then((data) => {
        if (!active) return;
        if (data) {
          setToken(saved);
          setCustomer(data);
        } else {
          window.localStorage.removeItem(storageKey);
        }
        setReady(true);
      })
      .catch(() => {
        if (!active) return;
        setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  async function openSession(path: string, payload: unknown): Promise<string | null> {
    const response = await fetch(`${apiBase()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) return readError(response);
    const body = (await response.json()) as { token?: string; data?: AccountCustomer };
    if (!body.token || !body.data) return 'The account could not be opened.';
    window.localStorage.setItem(storageKey, body.token);
    setToken(body.token);
    setCustomer(normalizeCustomer(body.data));
    return null;
  }

  async function sendAccount(path: string, method: string, payload?: unknown): Promise<string | null> {
    if (!token) return 'Sign in to continue.';
    const response = await fetch(`${apiBase()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (response.status === 401) {
      window.localStorage.removeItem(storageKey);
      setToken(null);
      setCustomer(null);
      return 'Sign in to continue.';
    }
    if (!response.ok) return readError(response);
    const body = (await response.json()) as { data?: AccountCustomer };
    if (!body.data) return 'The account could not be updated.';
    setCustomer(normalizeCustomer(body.data));
    return null;
  }

  const value: AccountContextValue = {
    ready,
    customer,
    token,
    login: (email, password) => openSession('/api/account/login', { email, password }),
    register: (input) => openSession('/api/account/register', input),
    resetPassword: (tokenValue, password) => openSession('/api/account/reset-password', { token: tokenValue, password }),
    updateProfile: (input) => sendAccount('/api/account/profile', 'PATCH', input),
    saveAddress: (input, id) =>
      id ? sendAccount(`/api/account/addresses/${id}`, 'PATCH', input) : sendAccount('/api/account/addresses', 'POST', input),
    deleteAddress: (id) => sendAccount(`/api/account/addresses/${id}`, 'DELETE'),
    logout: () => {
      window.localStorage.removeItem(storageKey);
      setToken(null);
      setCustomer(null);
    },
  };

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount(): AccountContextValue {
  const value = useContext(AccountContext);
  if (!value) throw new Error('useAccount must be used within AccountProvider');
  return value;
}
