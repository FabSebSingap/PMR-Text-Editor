# Plume

Éditeur de texte pour Windows avec mise en forme, sauvegarde locale, impression, export et assistance rédactionnelle/dictée exécutées sur l’ordinateur.

## Installer Ollama et Qwen

1. Téléchargez Ollama pour Windows depuis [ollama.com/download](https://ollama.com/download), puis lancez le programme d’installation.
2. Ouvrez PowerShell et vérifiez qu’Ollama est disponible :

   ```powershell
   ollama --version
   ```

3. Téléchargez le modèle Qwen utilisé par défaut dans Plume :

   ```powershell
   ollama pull qwen2.5-coder:7b
   ```

   Le téléchargement peut prendre plusieurs minutes et nécessite plusieurs Go d’espace disque.
4. Vérifiez que le modèle est installé :

   ```powershell
   ollama list
   ```

   La liste doit contenir `qwen2.5-coder:7b`. Ollama doit rester démarré pendant l’utilisation de Plume. Si la commande `ollama` n’est pas reconnue, terminez l’installation et ouvrez une nouvelle fenêtre PowerShell.

## Démarrer Plume

1. Plume utilise Python 3.11. Si `py -3.11 --version` indique que cette version est absente, exécutez cette commande dans PowerShell pour l’installer avec WinGet :

   ```powershell
   winget install --id Python.Python.3.11 -e
   ```

   Cette étape requiert WinGet et une connexion Internet.
2. Double-cliquez sur `InstallerPlume.bat`. Il met pip à jour, installe Faster-Whisper, python-docx, Pocket TTS et Qwen3-TTS, puis vérifie que les deux moteurs vocaux locaux peuvent être chargés. L’installation peut prendre plusieurs minutes. Si elle échoue, consultez les erreurs affichées avant de lancer Plume.
3. Facultatif : pour installer Chatterbox Turbo et Nano, installez d’abord Git for Windows puis double-cliquez sur `InstallerChatterbox.bat`. Chatterbox est installé dans `%LOCALAPPDATA%\Plume\chatterbox-env`, un environnement Python indépendant qui ne modifie pas les dépendances de Pocket TTS ou Qwen3-TTS.
4. Facultatif : pour installer Kokoro-82M, double-cliquez sur `InstallerKokoro.bat`. Il utilise l’environnement indépendant `%LOCALAPPDATA%\Plume\kokoro-env`.
5. Double-cliquez sur `Lancer.bat`. L’éditeur utilise Python 3.11 et s’ouvre sur `http://127.0.0.1:8765`.
6. Autorisez l’accès au microphone lorsque vous utilisez le bouton **Dicter**.

## Lecture avec une voix enregistrée

1. Pour Pocket TTS, après l’installation des dépendances avec `InstallerPlume.bat`, créez un compte Hugging Face, acceptez les conditions du modèle [`kyutai/pocket-tts`](https://huggingface.co/kyutai/pocket-tts), puis connectez le compte dans PowerShell avec `hf auth login`. Cette autorisation est requise pour ses poids de clonage vocal. Qwen3-TTS ne requiert pas cette étape.
2. Dans Plume, ouvrez **Voix et atelier**, puis **Enregistrer une voix…**. Lisez exactement le texte prérempli d’une voix naturelle si vous souhaitez pouvoir utiliser Qwen3-TTS; Pocket TTS et Chatterbox ne nécessitent pas la transcription. Confirmez le consentement, enregistrez une parole claire dans une pièce calme et écoutez l’aperçu avant d’ajouter la voix; les prises presque silencieuses ou saturées sont refusées.
3. Choisissez le moteur, la voix puis cliquez sur **Lire le document**. Pocket TTS, Qwen3-TTS et Chatterbox utilisent une voix enregistrée; Kokoro-82M utilise ses voix prédéfinies, indépendantes des voix clonées. Kokoro propose des voix françaises, anglaises, espagnoles, hindi, italiennes et portugaises brésiliennes. Choisissez une voix correspondant à la langue du texte; pour le français, utilisez Siwis. Le choix du moteur est conservé sur cet appareil. Les textes longs sont découpés automatiquement en passages lus dans l’ordre; Pocket TTS est le plus léger et fonctionne sur le processeur, tandis que Qwen3-TTS peut être lent sur CPU. Chatterbox ne lit que l’anglais et nécessite un échantillon vocal de plus de 5 secondes. Les anciennes voix Pocket sans transcription doivent être réenregistrées avec le texte exact pour être utilisées par Qwen3-TTS.

À la première installation, les environnements isolés Chatterbox et Kokoro téléchargent leurs dépendances; au premier usage, les poids et les voix sélectionnés sont téléchargés depuis Hugging Face. Une connexion Internet est nécessaire pour ces téléchargements. Ensuite, le texte, les échantillons vocaux et les synthèses restent sur l’ordinateur. Les profils et échantillons vocaux locaux sont stockés dans `%LOCALAPPDATA%\Plume\voices` et peuvent être supprimés depuis l’interface. Les profils enregistrés avec l’ancienne version de Plume restent utilisables avec Pocket TTS. Les voix Gemini répliquées avec une ancienne version ne sont pas supprimées de votre projet Google par cette mise à jour; supprimez-les depuis Google AI Studio si nécessaire.

Le modèle vocal Whisper `base` est téléchargé automatiquement lors de la première dictée (environ 145 Mo). Il est choisi pour réduire le délai sur CPU; le réglage `TEXTEDITOR_WHISPER_MODEL=small` permet de privilégier la précision au prix d’une transcription plus lente. Le premier chargement peut prendre un moment. Sur le laptop testé, la première génération par le modèle de rédaction prend environ 90 secondes pour son chargement initial, puis environ 10 secondes par courte requête. La transcription apparaît avant la retouche facultative par Qwen, qui se fait en arrière-plan.

## Fonctionnalités

- Plume n’ouvre ni ne crée de document au démarrage; les documents précédents restent accessibles dans la liste, et **Nouveau document** en crée un à la demande.

- Supprimez définitivement un document depuis la liste après confirmation; si le document ouvert est supprimé, le suivant s’ouvre automatiquement.
- Le document peut être fermé depuis l’éditeur sans supprimer son brouillon. Le bouton **Quitter** propose de l’enregistrer avant d’arrêter Plume.
- Lecture des documents avec Pocket TTS ou Qwen3-TTS en clonage vocal, Kokoro-82M avec ses voix prédéfinies multilingues, Chatterbox Turbo/Nano pour l’anglais, ou démarrage rapide avec une voix française Windows signalée comme locale.
- La lecture rapide nécessite une voix française installée dans Windows; elle n’apparaît pas si aucune voix française locale n’est disponible.
- Texte enrichi : titres, gras, italique, soulignement, listes et alignement.
- Enregistrement sur disque aux formats natif Plume (`.plumelocal`) et Microsoft Word (`.docx`); les fichiers `.plumelocal` peuvent être rouverts dans Plume.
- Documents également conservés dans le stockage local du navigateur; ouverture de fichiers Word `.docx`, `.txt`, `.md` et `.html`, export `.txt` et impression. L’import Word conserve les paragraphes, titres, mises en forme de base et tableaux; un document Word ouvert peut être relu avec **Lire le document**.
- Révision du document entier ou d’un passage sélectionné par `qwen2.5-coder:7b`, servi par Ollama sur la machine.
- Traduction du document entier ou d’un passage sélectionné vers 16 langues, avec détection automatique de la langue source et traitement par Ollama sur la machine.
- Dictée française par Faster-Whisper, avec retouche facultative par Qwen pour nettoyer ponctuation et erreurs de transcription.
- Aucun compte ni service cloud requis pour l’édition, la révision et la dictée. Les modèles peuvent nécessiter leur téléchargement initial.

Le serveur écoute uniquement sur `127.0.0.1`; il n’est pas exposé au réseau local. Les brouillons sont conservés dans le stockage du navigateur utilisé pour l’application. Utilisez **Exporter .txt** pour créer une copie indépendante.

## Configuration

Les variables `OLLAMA_MODEL`, `OLLAMA_URL`, `TEXTEDITOR_WHISPER_MODEL` et `TEXTEDITOR_PORT` permettent de changer le modèle, l’adresse d’Ollama, le modèle Whisper ou le port.

Pour les composants, les API locales et les flux entre Plume, Ollama et les moteurs vocaux, consultez [l’architecture logicielle](ARCHITECTURE.md).
