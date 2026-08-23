import QRCode from 'qrcode';

// Returns a PNG buffer encoding the booking reference (and a verification URL).
// We encode a small JSON payload rather than the raw ref so a scanner app
// (or the organiser's check-in screen) can validate it without a DB lookup by ref alone.
export async function generateQrBuffer(bookingRef, showId) {
  const payload = JSON.stringify({ ref: bookingRef, show: showId });
  return QRCode.toBuffer(payload, { errorCorrectionLevel: 'M', width: 300 });
}
