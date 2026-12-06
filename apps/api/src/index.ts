import { createApp } from './app';
import { sendWithResend } from './email';

export default createApp({ now: () => Date.now(), sendEmail: sendWithResend });
