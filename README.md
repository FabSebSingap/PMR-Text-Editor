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
2. Double-cliquez sur `InstallerPlume.bat`. Il met pip à jour, installe Faster-Whisper, python-docx, Pocket TTS et Qwen3-TTS, puis vérifie que les deux moteurs vocaux peuvent être chargés. L’installation peut prendre plusieurs minutes. Si elle échoue, consultez les erreurs affichées avant de lancer Plume.
3. Double-cliquez sur `Lancer.bat`. L’éditeur utilise Python 3.11 et s’ouvre sur `http://127.0.0.1:8765`.
4. Autorisez l’accès au microphone lorsque vous utilisez le bouton **Dicter**.

## Lecture avec une voix enregistrée

1. Pour Pocket TTS, après l’installation des dépendances avec `InstallerPlume.bat`, créez un compte Hugging Face, acceptez les conditions du modèle [`kyutai/pocket-tts`](https://huggingface.co/kyutai/pocket-tts), puis connectez le compte dans PowerShell avec `hf auth login`. Cette autorisation est requise pour ses poids de clonage vocal. Qwen3-TTS ne requiert pas cette étape.
2. Dans Plume, ouvrez **Voix et atelier**, puis **Enregistrer une voix…**. Lisez exactement le texte prérempli d’une voix naturelle pendant 5 à 15 secondes si vous souhaitez pouvoir utiliser Qwen3-TTS; Pocket TTS ne nécessite pas la transcription. Confirmez le consentement, enregistrez une parole claire dans une pièce calme et écoutez l’aperçu avant d’ajouter la voix; les prises presque silencieuses ou saturées sont refusées.
3. Sélectionnez **Pocket TTS** ou **Qwen3-TTS**, choisissez la voix puis cliquez sur **Lire le document**. Le choix est conservé sur cet appareil. Les textes longs sont découpés automatiquement en passages lus dans l’ordre; le premier passage est plus court pour démarrer la lecture plus tôt. Pocket TTS est le plus léger et fonctionne sur le processeur; Qwen3-TTS peut être lent sur CPU. Les anciennes voix Pocket sans transcription doivent être réenregistrées avec le texte exact pour être utilisées par Qwen3-TTS.

Au premier usage de chaque moteur, ses poids sont téléchargés depuis Hugging Face; une connexion Internet est nécessaire pour l’installation et les téléchargements. Ensuite, le texte, les échantillons de voix et la synthèse restent sur l’ordinateur. Les profils vocaux sont stockés dans `%LOCALAPPDATA%\Plume\voices` et peuvent être supprimés depuis l’interface. Les profils enregistrés avec l’ancienne version de Plume restent utilisables avec Pocket TTS. N’enregistrez et ne reproduisez que des voix dont la personne a explicitement accepté l’usage.

Le modèle vocal Whisper `base` est téléchargé automatiquement lors de la première dictée (environ 145 Mo). Il est choisi pour réduire le délai sur CPU; le réglage `TEXTEDITOR_WHISPER_MODEL=small` permet de privilégier la précision au prix d’une transcription plus lente. Le premier chargement peut prendre un moment. Sur le laptop testé, la première génération par le modèle de rédaction prend environ 90 secondes pour son chargement initial, puis environ 10 secondes par courte requête. La transcription apparaît avant la retouche facultative par Qwen, qui se fait en arrière-plan.

## Fonctionnalités

- Plume ouvre un nouveau document vierge au démarrage; les documents précédents restent accessibles dans la liste.
- Supprimez définitivement un document depuis la liste après confirmation; si le document ouvert est supprimé, le suivant s’ouvre automatiquement.
- Le document peut être fermé depuis l’éditeur sans supprimer son brouillon. Le bouton **Quitter** propose de l’enregistrer avant d’arrêter Plume.
- Lecture des documents avec le choix de Pocket TTS ou Qwen3-TTS, ou démarrage rapide avec une voix française Windows signalée comme locale.
- La lecture rapide nécessite une voix française installée dans Windows; elle n’apparaît pas si aucune voix française locale n’est disponible.
- Texte enrichi : titres, gras, italique, soulignement, listes et alignement.
- Enregistrement sur disque aux formats natif Plume (`.plumelocal`) et Microsoft Word (`.docx`); les fichiers `.plumelocal` peuvent être rouverts dans Plume.
- Documents également conservés dans le stockage local du navigateur; ouverture de fichiers `.txt`, `.md` et `.html`, export `.txt` et impression.
- Révision du document entier ou d’un passage sélectionné par `qwen2.5-coder:7b`, servi par Ollama sur la machine.
- Dictée française par Faster-Whisper, avec retouche facultative par Qwen pour nettoyer ponctuation et erreurs de transcription.
- Aucun compte ni service cloud requis pour l’édition, la révision et la dictée. Les modèles peuvent nécessiter leur téléchargement initial.

Le serveur écoute uniquement sur `127.0.0.1`; il n’est pas exposé au réseau local. Les brouillons sont conservés dans le stockage du navigateur utilisé pour l’application. Utilisez **Exporter .txt** pour créer une copie indépendante.

## Configuration

Les variables `OLLAMA_MODEL`, `OLLAMA_URL`, `TEXTEDITOR_WHISPER_MODEL` et `TEXTEDITOR_PORT` permettent de changer le modèle, l’adresse d’Ollama, le modèle Whisper ou le port.
