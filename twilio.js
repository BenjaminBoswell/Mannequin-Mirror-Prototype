import twilio from 'twilio';

export async function sendSMS(to, body) {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER } = process.env;
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_PHONE_NUMBER) {
    const error = new Error('Twilio SMS is not configured.');
    error.code = 'SMS_NOT_CONFIGURED';
    throw error;
  }

  const client = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);
  const message = await client.messages.create({ from: TWILIO_PHONE_NUMBER, to, body });
  return { sid: message.sid, status: message.status };
}
