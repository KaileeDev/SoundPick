import Slider, { type SliderProps } from '@react-native-community/slider';
import { isMac } from '../lib/desktop';

export default function PlatformSlider({ onSlidingCancel: _onSlidingCancel, ...props }: SliderProps & { onSlidingCancel?: () => void }) {
  // Mac idiom sliders supply their own appearance and reject custom track/knob colors.
  return isMac
    ? <Slider {...props} minimumTrackTintColor={undefined} maximumTrackTintColor={undefined} thumbTintColor={undefined} />
    : <Slider {...props} />;
}
