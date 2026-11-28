import { HStack, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { font, foregroundStyle, lineLimit, minimumScaleFactor } from '@expo/ui/swift-ui/modifiers';
import { createWidget } from 'expo-widgets';

/** Home Screen and Lock Screen widget: today's screen time and the top category. The app writes
 * the props (client/widget.js); the widget runs in its own bundle, so everything it uses is
 * declared inside the function.
 * @typedef {{total:string,topCategory:string,scope:string,updated:string}} TodayProps */

/** @param {TodayProps} props @param {import('expo-widgets').WidgetEnvironment} environment */
function TodayWidget(props, environment) {
  'widget';
  const family = environment.widgetFamily;
  if (family === 'accessoryInline') return <Text>{`Screen time ${props.total}`}</Text>;
  if (family === 'accessoryCircular')
    return (
      <VStack>
        <Text modifiers={[font({ size: 10 })]}>today</Text>
        <Text
          modifiers={[
            font({ size: 14, weight: 'semibold' }),
            minimumScaleFactor(0.6),
            lineLimit(1),
          ]}
        >
          {props.total}
        </Text>
      </VStack>
    );
  if (family === 'accessoryRectangular')
    return (
      <VStack alignment="leading">
        <Text modifiers={[font({ size: 12 })]}>Screen time today</Text>
        <Text
          modifiers={[font({ size: 20, weight: 'semibold', design: 'monospaced' }), lineLimit(1)]}
        >
          {props.total}
        </Text>
        {props.topCategory ? (
          <Text modifiers={[font({ size: 11 }), lineLimit(1)]}>{props.topCategory}</Text>
        ) : null}
      </VStack>
    );
  return (
    <VStack alignment="leading">
      <Text modifiers={[font({ size: 12, weight: 'medium' }), foregroundStyle('#666666')]}>
        Today · {props.scope}
      </Text>
      <Spacer />
      <Text
        modifiers={[
          font({ size: 30, weight: 'semibold', design: 'monospaced' }),
          foregroundStyle('#171717'),
          minimumScaleFactor(0.6),
          lineLimit(1),
        ]}
      >
        {props.total}
      </Text>
      {props.topCategory ? (
        <Text modifiers={[font({ size: 12 }), foregroundStyle('#4d4d4d'), lineLimit(1)]}>
          {props.topCategory}
        </Text>
      ) : null}
      <HStack>
        <Text modifiers={[font({ size: 10 }), foregroundStyle('#666666')]}>
          Updated {props.updated}
        </Text>
        <Spacer />
      </HStack>
    </VStack>
  );
}

export default createWidget('TodayWidget', TodayWidget);
