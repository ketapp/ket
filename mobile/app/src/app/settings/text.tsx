// Settings › Text size: how large ket draws its words on this phone, from
// Small to Boomer. Choosing one reloads the app to draw in it, since every
// style is made at load (lib/text-size.ts).

import { router } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';

import { Check } from '../../components/icons';
import { CardNote, Masthead, Row, RuledCard, Screen } from '../../components/ui';
import { TEXT_SIZES, chooseTextSize, textSize } from '../../lib/text-size';
import { t } from '../../lib/theme';

export default function TextSizeSettings() {
  return (
    <Screen>
      <Masthead
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/settings'))}
        title="Text size"
        line={textSize.label}
      />
      <ScrollView contentContainerStyle={styles.page}>
        <RuledCard>
          {TEXT_SIZES.map((choice) => (
            <Row
              key={choice.key}
              ruled
              title={choice.label}
              detail={choice.key === 'medium' ? `${percent(choice.scale)} · the default` : percent(choice.scale)}
              meta={choice.key === textSize.key ? <Check size={18} color={t.text} weight={2.2} /> : undefined}
              onPress={() => chooseTextSize(choice.key)}
            />
          ))}
        </RuledCard>
        <CardNote>Every screen draws its words at this size. ket reopens to change it.</CardNote>
      </ScrollView>
    </Screen>
  );
}

function percent(scale: number): string {
  return `${Math.round(scale * 100)}%`;
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 16, paddingTop: 22, gap: 18, paddingBottom: 40 },
});
