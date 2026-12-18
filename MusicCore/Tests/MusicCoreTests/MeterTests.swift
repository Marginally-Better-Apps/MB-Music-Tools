import MusicCore
import Testing

struct MeterTests {
    @Test func parsesValidSignatures() {
        #expect(TimeSignature("7/8") == TimeSignature(beats: 7, unit: 8))
        #expect(TimeSignature("1/32")?.unitName == "thirty-second note")
    }

    @Test(arguments: ["", "4", "0/4", "33/4", "4/3", "a/b", "4/4/4"])
    func rejectsInvalidSignatures(text: String) {
        #expect(TimeSignature(text) == nil)
    }

    @Test func clampsProgrammaticSignatures() {
        #expect(TimeSignature(beats: 40, unit: 5) == TimeSignature(beats: 32, unit: 4))
    }

    @Test func knowsItsPresets() {
        #expect(TimeSignature.presets.map(\.description) == ["2/4", "3/4", "4/4", "6/8"])
        #expect(TimeSignature.common.isPreset)
        #expect(!TimeSignature(beats: 5, unit: 4).isPreset)
    }

    @Test func offersRhythmsInMusicalOrder() {
        #expect(ClickRhythm.allCases.map(\.clicksPerBeat) == [0.25, 0.5, 1, 2, 3, 4])
        #expect(ClickRhythm.whole.pulsesPerBeat == 1)
        #expect(ClickRhythm.triplet.pulsesPerBeat == 3)
    }

    @Test func describesTheBeatForVoiceOver() {
        let meter = TimeSignature.common
        #expect(BeatDescription.spoken(playing: false, position: .stopped, pulsesPerBeat: 1, meter: meter) == "Stopped, 4/4")
        #expect(BeatDescription.spoken(playing: true, position: .stopped, pulsesPerBeat: 1, meter: meter) == "Waiting for beat 1, 4/4")
        #expect(
            BeatDescription.spoken(playing: true, position: BeatPosition(beat: 2, phase: 3), pulsesPerBeat: 4, meter: meter)
                == "Beat 2 of 4, pulse 3 of 4, 4/4"
        )
    }
}
