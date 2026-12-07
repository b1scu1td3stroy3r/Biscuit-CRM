import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

// Creates a PaymentIntent and returns ONLY its client_secret. The card is
// collected and confirmed in the browser via Stripe Elements, so raw card data
// never reaches this server. The Stripe secret key is read from server env only.
export async function POST(req: Request) {
  try {
    const { amount, contact } = await req.json();

    const apiKey = process.env.STRIPE_SECRET_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'Payments are not configured on the server.' },
        { status: 500 }
      );
    }

    const amountNumber = Number(amount);
    if (!amountNumber || amountNumber <= 0) {
      return NextResponse.json(
        { error: 'Amount must be greater than zero.' },
        { status: 400 }
      );
    }

    const params = new URLSearchParams();
    params.append('amount', String(Math.round(amountNumber * 100)));
    params.append('currency', 'gbp');
    params.append('payment_method_types[0]', 'card');
    params.append(
      'description',
      `Over-the-phone payment for ${contact?.company || contact?.name || 'customer'} [${contact?.accountNumber || ''}]`
    );
    if (contact?.accountNumber) {
      params.append('metadata[accountNumber]', String(contact.accountNumber));
    }
    if (contact?.company) {
      params.append('metadata[company]', String(contact.company));
    }

    const res = await fetch('https://api.stripe.com/v1/payment_intents', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    const data = await res.json();
    if (!res.ok) {
      return NextResponse.json(
        { error: data.error?.message || 'Could not create payment.' },
        { status: res.status }
      );
    }

    return NextResponse.json({
      clientSecret: data.client_secret,
      paymentIntentId: data.id,
    });
  } catch {
    return NextResponse.json(
      { error: 'Payment setup failed.' },
      { status: 500 }
    );
  }
}
