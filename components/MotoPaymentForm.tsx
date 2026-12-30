'use client';

import React, { useMemo, useRef, useState } from 'react';
// "pure" loads Stripe's script only when a payment form opens, not for everyone who visits Biscuit.
import { loadStripe } from '@stripe/stripe-js/pure';
import {
  Elements,
  CardElement,
  useStripe,
  useElements,
} from '@stripe/react-stripe-js';
import { cardIn, home, homeUnit } from '../packages/storage/src/homeCurrency';
import StripeConnection, { useStripeAccount } from './StripeConnection';

export interface MotoContact {
  id?: number;
  name: string;
  company?: string;
  accountNumber: string;
  email?: string;
}

export interface MotoPaymentFormProps {
  contact: MotoContact;
  /** Called before a new charge. Returns the invoice it's for, or throws if the card shouldn't be charged. */
  beforeCharge?: () => Promise<string | undefined>;
  onPaid: (amount: number, stripeId: string) => void | Promise<void>;
  onClose: () => void;
  initialAmount?: string;
  /** May connect or disconnect the business's Stripe account. */
  canManage?: boolean;
}

/** One payment being tried. Kept until Stripe gives a clear answer, so pressing the button again can't charge twice. */
interface Attempt {
  id: string;
  amount: number;
  invoice?: string;
  stripeId?: string;
  clientSecret?: string;
  paymentMethod?: string;
}

function InnerForm({ contact, beforeCharge, onPaid, onClose, initialAmount, moto, testMode }: MotoPaymentFormProps & { moto: boolean; testMode: boolean }) {
  const stripe = useStripe();
  const elements = useElements();
  const [amount, setAmount] = useState(initialAmount || '');
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const attempt = useRef<Attempt | null>(null);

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
    let now: Attempt;
    try {
      if (attempt.current?.amount !== amountNumber) {
        const invoice = await beforeCharge?.();
        attempt.current = { id: crypto.randomUUID(), amount: amountNumber, invoice };
      }
      now = attempt.current!;
      // Phone payments: Stripe turns the card into a one-off reference, and the server confirms it.
      if (moto && !now.paymentMethod) {
        const made = await stripe.createPaymentMethod({ type: 'card', card });
        if (made.error) throw new Error(made.error.message || 'Check the card details.');
        now.paymentMethod = made.paymentMethod.id;
      }
      let status: string | undefined;
      if (moto || !now.clientSecret) {
        // The business's Stripe key stays on the server; the browser gets a secret for this one payment.
        const res = await fetch('/api/stripe/payment-intent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: amountNumber, contact, attempt: now.id, invoice: now.invoice, paymentMethod: now.paymentMethod, ...cardIn() }),
        });
        const data = await res.json();
        if (!res.ok || !data.clientSecret) {
          // Keep the attempt while Stripe may still have it, so another press can't be a second charge.
          if (data.code !== 'RETRY' && data.code !== 'CHECK_STRIPE') attempt.current = null;
          throw new Error(data.error || 'Could not start the payment.');
        }
        if (!moto && home() !== 'GBP' && data.currency !== home().toLowerCase()) { attempt.current = null; throw new Error('Stripe didn’t say which currency this is in, so nothing was charged. Reload Biscuit CRM and try again.'); }
        now.clientSecret = data.clientSecret;
        now.stripeId = data.paymentIntentId;
        status = data.status;
      }
      if (!moto) {
        // The card number goes from Stripe's own field straight to Stripe, never to Biscuit's server.
        const result = await stripe.confirmCardPayment(now.clientSecret!, { payment_method: { card } });
        // If an earlier try went through but the answer got lost, Stripe says so here instead of charging again.
        status = result.paymentIntent?.status ?? result.error?.payment_intent?.status;
        if (status !== 'succeeded' && result.error) throw new Error(result.error.message || 'Payment declined.');
      }
      if (status !== 'succeeded') throw new Error(`Payment ${status || 'was not completed'}.`);
    } catch (err: any) {
      setError(err instanceof TypeError ? 'The connection dropped. Press the button again: it won’t charge twice.' : err?.message || 'Payment failed.');
      setProcessing(false);
      return;
    }
    // The card has been charged. Nothing after this may look like a failed payment, or it would be taken again.
    setSuccess(true);
    setProcessing(false);
    try {
      await onPaid(amountNumber, now.stripeId ?? '');
    } catch (err: any) {
      alert(`The card payment went through, but Biscuit CRM couldn't record it: ${err?.message || err} Record it on the Invoices tab.`);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {testMode && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs">
          Stripe test mode: no real money moves, but Biscuit CRM will still mark the invoice as paid.
        </div>
      )}
      {error && (
        <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs">
          Payment taken.
        </div>
      )}

      <div>
        <label className="block text-xs font-semibold text-slate-300 mb-1">
          Total Charge ({homeUnit()})
        </label>
        <input aria-label="Total Charge"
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
        <div className="as-dark w-full bg-slate-950 border border-slate-800 rounded-xl p-3">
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
          Card data is handled directly by Stripe and never reaches Biscuit CRM servers.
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
          disabled={processing || success || !stripe}
          className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs disabled:opacity-50"
        >
          {processing ? 'Taking payment…' : success ? 'Paid' : 'Take payment'}
        </button>
      </div>
    </form>
  );
}

export function MotoPaymentForm(props: MotoPaymentFormProps) {
  const [account] = useStripeAccount();
  const publishableKey = account?.connected ? account.publishableKey : '';
  const stripePromise = useMemo(() => (publishableKey ? loadStripe(publishableKey) : null), [publishableKey]);
  if (!account?.connected) return <StripeConnection status={account} canManage={!!props.canManage} />;
  return (
    <Elements key={publishableKey} stripe={stripePromise}>
      <InnerForm {...props} moto={account.moto} testMode={account.mode === 'test'} />
    </Elements>
  );
}
