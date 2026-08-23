import nodemailer from 'nodemailer';

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 587),
  secure: false,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
});

export async function sendBookingConfirmation({ to, bookingRef, showTitle, showDatetime, seats, qrBuffer }) {
  const seatList = seats.map((s) => `${s.row_label}${s.seat_number} (${s.category})`).join(', ');
  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject: `Booking confirmed — ${bookingRef}`,
    html: `
      <h2>Your booking is confirmed 🎟️</h2>
      <p><strong>Reference:</strong> ${bookingRef}</p>
      <p><strong>Show:</strong> ${showTitle} — ${new Date(showDatetime).toLocaleString()}</p>
      <p><strong>Seats:</strong> ${seatList}</p>
      <p>Your QR ticket is attached. Present it at entry.</p>
    `,
    attachments: [{ filename: `${bookingRef}.png`, content: qrBuffer, cid: 'qr' }],
  });
}

export async function sendWaitlistOffer({ to, showTitle, category, offerUrl, expiresAt }) {
  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject: `A seat opened up — ${showTitle}`,
    html: `
      <h2>Good news — a ${category} seat is available</h2>
      <p>You're next in line for <strong>${showTitle}</strong>. Complete your booking before
      <strong>${new Date(expiresAt).toLocaleString()}</strong> or the seat moves to the next person.</p>
      <p><a href="${offerUrl}">Complete booking</a></p>
    `,
  });
}
