'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAccount, type SavedAddress } from '@/lib/account-context';
import { INDIAN_STATES } from '@/components/checkout/CheckoutForm';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

const emptyAddress = {
  label: 'Home',
  line1: '',
  line2: '',
  city: '',
  state: 'Maharashtra',
  pincode: '',
  isDefault: false,
};

export default function ProfilePage() {
  const router = useRouter();
  const { ready, customer, updateProfile, saveAddress, deleteAddress, logout } = useAccount();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [profileMessage, setProfileMessage] = useState('');
  const [profileError, setProfileError] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [address, setAddress] = useState(emptyAddress);
  const [addressError, setAddressError] = useState('');
  const [savingAddress, setSavingAddress] = useState(false);

  useEffect(() => {
    if (!ready) return;
    if (!customer) {
      router.replace('/login?next=/account/profile');
      return;
    }
    setName(customer.name);
    setPhone(customer.phone);
  }, [ready, customer, router]);

  async function onSaveProfile(event: FormEvent) {
    event.preventDefault();
    setSavingProfile(true);
    setProfileError('');
    setProfileMessage('');
    const message = await updateProfile({ name: name.trim(), phone: phone.replace(/\D/g, '') });
    setSavingProfile(false);
    if (message) {
      setProfileError(message);
      return;
    }
    setProfileMessage('Profile saved.');
  }

  function startAdd() {
    setEditingId(null);
    setAddress({ ...emptyAddress, isDefault: (customer?.addresses.length ?? 0) === 0 });
    setAddressError('');
    setShowForm(true);
  }

  function startEdit(saved: SavedAddress) {
    setEditingId(saved.id);
    setAddress({
      label: saved.label,
      line1: saved.line1,
      line2: saved.line2,
      city: saved.city,
      state: saved.state,
      pincode: saved.pincode,
      isDefault: saved.isDefault,
    });
    setAddressError('');
    setShowForm(true);
  }

  async function onSaveAddress(event: FormEvent) {
    event.preventDefault();
    setSavingAddress(true);
    setAddressError('');
    const message = await saveAddress(
      {
        label: address.label.trim() || 'Home',
        line1: address.line1.trim(),
        line2: address.line2.trim(),
        city: address.city.trim(),
        state: address.state,
        pincode: address.pincode.replace(/\D/g, ''),
        isDefault: address.isDefault,
      },
      editingId ?? undefined
    );
    setSavingAddress(false);
    if (message) {
      setAddressError(message);
      return;
    }
    setShowForm(false);
    setEditingId(null);
  }

  async function onDelete(id: string) {
    setAddressError('');
    const message = await deleteAddress(id);
    if (message) setAddressError(message);
  }

  if (!ready || !customer) {
    return (
      <div className="container py-24 flex justify-center">
        <LoadingSpinner size="lg" label="Loading your profile..." />
      </div>
    );
  }

  return (
    <div className="container max-w-3xl space-y-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 sm:text-3xl">My Profile</h1>
          <p className="mt-1 text-sm text-neutral-500">Your account details and saved delivery addresses.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/account"
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
          >
            Your Orders
          </Link>
          <button
            type="button"
            onClick={() => {
              logout();
              router.push('/');
            }}
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
          >
            Sign out
          </button>
        </div>
      </div>

      <form onSubmit={onSaveProfile} className="space-y-4 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-neutral-900">Account details</h2>
        <label className="block text-xs font-medium text-neutral-700">
          Full name
          <input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </label>
        <label className="block text-xs font-medium text-neutral-700">
          Email
          <input
            readOnly
            value={customer.email}
            className="mt-1 w-full rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 text-sm text-neutral-600"
          />
        </label>
        <label className="block text-xs font-medium text-neutral-700">
          Phone
          <input
            required
            inputMode="numeric"
            maxLength={10}
            value={phone}
            onChange={(event) => setPhone(event.target.value.replace(/\D/g, ''))}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </label>
        {profileError && <p className="text-sm font-medium text-red-600">{profileError}</p>}
        {profileMessage && <p className="text-sm font-medium text-emerald-700">{profileMessage}</p>}
        <button
          type="submit"
          disabled={savingProfile}
          className="rounded-lg bg-primary-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
        >
          {savingProfile ? 'Saving...' : 'Save profile'}
        </button>
      </form>

      <section className="space-y-4 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-neutral-900">Saved addresses</h2>
          <button
            type="button"
            onClick={startAdd}
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
          >
            Add address
          </button>
        </div>

        {customer.addresses.length === 0 && !showForm && (
          <p className="text-sm text-neutral-500">No saved address yet. Add one to use it at checkout.</p>
        )}

        <div className="space-y-3">
          {customer.addresses.map((saved) => (
            <article key={saved.id} className="rounded-xl border border-neutral-200 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-neutral-900">
                    {saved.label}
                    {saved.isDefault && (
                      <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                        Default
                      </span>
                    )}
                  </p>
                  <p className="mt-1 text-sm text-neutral-600">
                    {saved.line1}
                    {saved.line2 ? `, ${saved.line2}` : ''}
                  </p>
                  <p className="text-sm text-neutral-600">
                    {saved.city}, {saved.state} {saved.pincode}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => startEdit(saved)}
                    className="text-sm font-medium text-primary-700 hover:text-primary-800"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDelete(saved.id)}
                    className="text-sm font-medium text-red-600 hover:text-red-700"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>

        {showForm && (
          <form onSubmit={onSaveAddress} className="space-y-3 border-t border-neutral-100 pt-4">
            <h3 className="text-sm font-semibold text-neutral-900">{editingId ? 'Edit address' : 'New address'}</h3>
            <label className="block text-xs font-medium text-neutral-700">
              Label
              <input
                value={address.label}
                onChange={(event) => setAddress({ ...address, label: event.target.value })}
                className="mt-1 w-full rounded-lg border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                placeholder="Home, Work, or Other"
              />
            </label>
            <label className="block text-xs font-medium text-neutral-700">
              Flat, House no., Building, Apartment
              <input
                required
                value={address.line1}
                onChange={(event) => setAddress({ ...address, line1: event.target.value })}
                className="mt-1 w-full rounded-lg border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
            </label>
            <label className="block text-xs font-medium text-neutral-700">
              Area, Street, Sector, Village
              <input
                value={address.line2}
                onChange={(event) => setAddress({ ...address, line2: event.target.value })}
                className="mt-1 w-full rounded-lg border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block text-xs font-medium text-neutral-700">
                City
                <input
                  required
                  value={address.city}
                  onChange={(event) => setAddress({ ...address, city: event.target.value })}
                  className="mt-1 w-full rounded-lg border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </label>
              <label className="block text-xs font-medium text-neutral-700">
                State
                <select
                  value={address.state}
                  onChange={(event) => setAddress({ ...address, state: event.target.value })}
                  className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  {INDIAN_STATES.map((state) => (
                    <option key={state} value={state}>
                      {state}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium text-neutral-700">
                PIN code
                <input
                  required
                  inputMode="numeric"
                  maxLength={6}
                  value={address.pincode}
                  onChange={(event) => setAddress({ ...address, pincode: event.target.value.replace(/\D/g, '') })}
                  className="mt-1 w-full rounded-lg border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm text-neutral-700">
              <input
                type="checkbox"
                checked={address.isDefault}
                onChange={(event) => setAddress({ ...address, isDefault: event.target.checked })}
              />
              Use as default address
            </label>
            {addressError && <p className="text-sm font-medium text-red-600">{addressError}</p>}
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={savingAddress}
                className="rounded-lg bg-primary-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
              >
                {savingAddress ? 'Saving...' : 'Save address'}
              </button>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
