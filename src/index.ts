import 'dotenv/config';
import { createApp } from './app';
import { loadConfig } from './config';

const config = loadConfig();
const app = createApp();

app.listen(config.port, () => {
  console.log(`BookToday API listening on port ${config.port}`);
});
