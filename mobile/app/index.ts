// The app's entry. Siri's commands are answered from here rather than from
// a screen: Siri can start ket in the background, where nothing is drawn and
// Expo Router never loads the routes — see lib/siri.ts.

import './src/lib/polyfills';
import { startSiri } from './src/lib/siri';
// Expo Router's own entry, last, as its docs ask.
import 'expo-router/entry';

startSiri();
