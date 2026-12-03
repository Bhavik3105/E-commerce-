'use client';

import { useEffect, useMemo, useState } from 'react';
import { apiBase } from '@/lib/api';

interface Lead {
  id: string;
  name: string;
  email: string;
  phone: string;
  createdAt: string;
}

function joinedOn(value: string): string {
  if (!value) return '';
  return new Date(value).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function LeadDesk({ token }: { token: string }) {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let active = true;
    fetch(`${apiBase()}/api/admin/leads`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as { data?: Lead[]; total?: number; message?: string };
        if (!response.ok) throw new Error(body.message || 'Could not load leads');
        return body;
      })
      .then((body) => {
        if (!active) return;
        setLeads(body.data ?? []);
        setTotal(body.total ?? body.data?.length ?? 0);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setMessage(err instanceof Error ? err.message : 'Could not load leads');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return leads;
    return leads.filter((lead) => `${lead.name} ${lead.email} ${lead.phone}`.toLowerCase().includes(needle));
  }, [leads, query]);

  if (loading) return <p className="mt-6 text-sm text-neutral-500">Loading leads…</p>;

  return (
    <div className="mt-6 space-y-4">
      {message && <p className="text-sm text-neutral-700">{message}</p>}
      {leads.length === 0 ? (
        <div className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-500">
          No accounts yet. A lead appears here when someone creates an account.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm font-medium text-neutral-700">
              Search
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Name, mobile, email"
                className="mt-1 block w-56 rounded-lg border border-neutral-300 px-3 py-2 font-normal"
              />
            </label>
            <p className="pb-2 text-sm text-neutral-500">
              {query ? `${visible.length} of ${total}` : `${total} ${total === 1 ? 'lead' : 'leads'}`}
            </p>
          </div>
          {visible.length === 0 ? (
            <div className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-500">
              No leads match this search.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-neutral-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-neutral-200 bg-neutral-50 text-neutral-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">Name</th>
                    <th className="px-4 py-3 font-medium">Mobile number</th>
                    <th className="px-4 py-3 font-medium">Email</th>
                    <th className="px-4 py-3 font-medium">Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((lead) => (
                    <tr key={lead.id} className="border-b border-neutral-100 last:border-0">
                      <td className="px-4 py-3 font-medium text-neutral-900">{lead.name}</td>
                      <td className="px-4 py-3 text-neutral-700">+91 {lead.phone}</td>
                      <td className="px-4 py-3 text-neutral-700">{lead.email}</td>
                      <td className="px-4 py-3 text-neutral-500">{joinedOn(lead.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
