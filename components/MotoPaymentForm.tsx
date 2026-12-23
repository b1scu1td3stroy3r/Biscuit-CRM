'use client';

import React, { useState } from 'react';
import { loadStripe } from '@stripe/stripe-js';
import {
  Elements,
  CardElement,
  useStripe,
  useElements,
} from '@stripe/react-stripe-js';

// Publishable key is safe to expose to the browser. The SECRET key stays on the
// server (STRIPE_SECRET_KEY) and is used only by /api/stripe/payment-intent.
const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || '';
const stripePromise = publishableKey ? loadStripe(publishableKey) : null;

export interface MotoContact {
  id?: number;
  name: string;
  company?: string;
  accountNumber: string;
  email?: string;
}

export interface MotoPaymentFormProps {
  contact: MotoContact;
  onPaid: (amount: number) => void | Promise<void>;
  onClose: () => void;
  initialAmount?: string;
}

function InnerForm({ contact, onPaid, onClose, initialAmount }: MotoPaymentFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [amount, setAmount] = useState(initialAmount || '');
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!stripe || !elements) {
      setError('Payment system is still loading — try again in a moment.');
      return;
    }
    const card = elements.getElement(CardElement);
    if (!card) {
      setError('Card field is not ready.');
      return;
    }
    const amountNumber = Number(amount);
    if (!amountNumber || amountNumber <= 0) {
      setError('Enter a valid amount.');
      return;
    }

    setProcessing(true);
    try {
      // 1. Create the PaymentIntent server-side. The secret key never leaves the
      //    server; the browser only receives a single-use client_secret.
      const res = await fetch('/api/stripe/payment-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: amountNumber, contact }),
      });
      const data = await res.json();
      if (!res.ok || !data.clientSecret) {
        throw new Error(data.error || 'Could not start the payment.');
      }

      // 2. Confirm the card payment from the browser. The card number and CVC go
      //    straight from Stripe's iframe to Stripe — they never touch our server,
      //    which keeps the app in PCI-DSS SAQ-A scope.
      const result = await stripe.confirmCardPayment(data.clientSecret, {
        payment_method: { card },
      });

      if (result.error) {
        throw new Error(result.error.message || 'Payment declined.');
      }
      if (result.paymentIntent?.status !== 'succeeded') {
        throw new Error(
          `Payment ${result.paymentIntent?.status || 'was not completed'}.`
        );
      }

      setSuccess(true);
      await onPaid(amountNumber);
    } catch (err: any) {
      setError(err?.message || 'Payment failed.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs">
          Payment successfully authorized and captured.
        </div>
      )}

      <div>
        <label className="block text-xs font-semibold text-slate-300 mb-1">
          Total Charge (£)
        </label>
        <input
          type="number"
          step="0.01"
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono font-bold focus:outline-hidden focus:border-purple-400"
        />
      </div>

      <div>
        <label className="block text-xs font-semibold text-slate-300 mb-1">
          Card Details
        </label>
        <div className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3">
          <CardElement
            options={{
              style: {
                base: {
                  color: '#f1f5f9',
                  fontFamily: 'monospace',
                  fontSize: '13px',
                  '::placeholder': { color: '#64748b' },
                },
                invalid: { color: '#fb7185' },
              },
            }}
          />
        </div>
        <p className="text-[10px] text-slate-500 mt-1">
          Card data is handled directly by Stripe and never reaches Biscuit servers.
        </p>
      </div>

      <div className="flex items-center justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={processing || !stripe}
          className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs disabled:opacity-50"
        >
          {processing ? 'Authorizing...' : 'Process MOTO Payment'}
        </button>
      </div>
    </form>
  );
}

export function MotoPaymentForm(props: MotoPaymentFormProps) {
  if (!stripePromise) {
    return (
      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs">
        Stripe publishable key is not configured. Set{' '}
        <code>NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY</code> to enable card payments.
      </div>
    );
  }
  return (
    <Elements stripe={stripePromise}>
      <InnerForm {...props} />
    </Elements>
  );
}
