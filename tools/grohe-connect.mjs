import {createGrohe} from '../grohe.mjs';

const grohe=createGrohe();

try {
  await grohe.login();
  console.log('GROHE: Inloggningen lyckades.');
  console.log('Läge: Endast läsning.');
  console.log('Token sparad lokalt.');
} catch (error) {
  console.error('GROHE: Inloggningen misslyckades.');
  console.error('Felorsak:', error instanceof Error ? error.message : 'Okänt fel');
  process.exitCode=1;
}
