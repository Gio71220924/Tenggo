import { createApp } from './app';
import { sendEmail } from './email';

export default createApp({ now: () => Date.now(), sendEmail });
