Vosk Android 0.3.75 and the small French and English models
(vosk-model-small-fr-0.22, vosk-model-small-en-us-0.15) are Apache-2.0.
Model zips are fetched at Gradle preBuild from https://alphacephei.com/vosk/models
into android assets (gitignored) and shipped inside the Preview APK. They are
not stored in git. Runtime preparation copies them into app filesDir offline.
