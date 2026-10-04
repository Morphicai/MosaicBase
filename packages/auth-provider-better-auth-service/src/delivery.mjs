import nodemailer from 'nodemailer';
import { deliveryConfig, deliveryReady } from './method-catalog.mjs';

export function createDelivery(settings, options = {}) {
  return {
    async mail({ to, subject, text }) {
      if (!deliveryReady(settings, 'mail')) throw Error('Email delivery is not configured');
      const config = deliveryConfig(settings, 'mail');
      const transport = options.mailTransport || nodemailer.createTransport({ host: config.host, port: config.port, secure: config.secure,
        requireTLS: true, auth: { user: config.user, pass: config.smtpPass }, connectionTimeout: 10000, socketTimeout: 15000, logger: false, debug: false });
      try { await transport.sendMail({ from: config.from, to, subject, text, disableFileAccess: true, disableUrlAccess: true }); }
      catch { throw Error('Email delivery failed'); }
      finally { if (!options.mailTransport) transport.close(); }
    },
    async sms({ phoneNumber, code }) {
      if (!deliveryReady(settings, 'sms') || !/^\+[1-9]\d{6,14}$/.test(phoneNumber)) throw Error('SMS delivery is not configured');
      const config = deliveryConfig(settings, 'sms');
      try {
        const response = await (options.smsFetch || fetch)(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
          headers: { authorization: 'Basic ' + Buffer.from(config.accountSid + ':' + config.authToken).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ From: config.from, To: phoneNumber, Body: `Your sign-in code is ${code}. It expires in 5 minutes.` }),
        });
        if (!response.ok) throw Error('Rejected');
      } catch { throw Error('SMS delivery failed'); }
    },
  };
}
