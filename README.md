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

1. Qwen3-TTS dépend d’Accelerate 1.12, qui ne prend pas en charge Python 3.9. Si `py -3.11 --version` indique que Python 3.11 est absent, exécutez cette commande dans PowerShell pour l’installer avec WinGet :

   ```powershell
   winget install --id Python.Python.3.11 -e
   ```

   Cette étape requiert WinGet et une connexion Internet.
2. Double-cliquez sur `InstallerPlume.bat`. Il met pip à jour, installe Faster-Whisper, python-docx et Qwen3-TTS, puis vérifie que le moteur vocal peut être chargé. L’installation peut prendre plusieurs minutes. Si elle échoue, consultez les erreurs affichées avant de lancer Plume.
3. Double-cliquez sur `Lancer.bat`. L’éditeur utilise Python 3.11 et s’ouvre sur `http://127.0.0.1:8765`.
4. Autorisez l’accès au microphone lorsque vous utilisez le bouton **Dicter**.

## Lecture avec une voix enregistrée

1. Dans Plume, ouvrez **Voix et atelier**, puis **Enregistrer une voix…**. Le texte conseillé est prérempli : lisez-le mot pour mot. Confirmez le consentement, enregistrez 5 à 15 secondes de parole claire dans une pièce calme et écoutez l’aperçu avant d’ajouter la voix; les prises presque silencieuses ou saturées sont refusées.
2. Sélectionnez la voix, puis cliquez sur **Lire le document**. Les textes longs sont découpés automatiquement en passages lus dans l’ordre. La génération se fait sur le processeur et peut prendre du temps.

Au premier usage, le modèle Qwen3-TTS 0.6B est téléchargé depuis Hugging Face et nécessite plusieurs Go d’espace disque. Une connexion Internet est donc requise pour l’installation des dépendances et ce premier téléchargement; les enregistrements, le texte et la synthèse restent ensuite sur l’ordinateur. Les profils vocaux sont stockés dans `%LOCALAPPDATA%\Plume\voices` et peuvent être supprimés depuis l’interface. N’enregistrez et ne reproduisez que des voix dont la personne a explicitement accepté l’usage.

Le modèle vocal Whisper `base` est téléchargé automatiquement lors de la première dictée (environ 145 Mo). Il est choisi pour réduire le délai sur CPU; le réglage `TEXTEDITOR_WHISPER_MODEL=small` permet de privilégier la précision au prix d’une transcription plus lente. Le premier chargement peut prendre un moment. Sur le laptop testé, la première génération par le modèle de rédaction prend environ 90 secondes pour son chargement initial, puis environ 10 secondes par courte requête. La transcription apparaît avant la retouche facultative par Qwen, qui se fait en arrière-plan.

## Fonctionnalités

- Plume ouvre un nouveau document vierge au démarrage; les documents précédents restent accessibles dans la liste.
- Le document peut être fermé depuis l’éditeur sans supprimer son brouillon. Le bouton **Quitter** propose de l’enregistrer avant d’arrêter Plume.
- Lecture vocale locale des documents avec une voix enregistrée et consentante; les longs textes sont découpés en passages, lus dans l’ordre et pré-générés pendant la lecture du passage précédent.
- Texte enrichi : titres, gras, italique, soulignement, listes et alignement.
- Enregistrement sur disque aux formats natif Plume (`.plumelocal`) et Microsoft Word (`.docx`); les fichiers `.plumelocal` peuvent être rouverts dans Plume.
- Documents également conservés dans le stockage local du navigateur; ouverture de fichiers `.txt`, `.md` et `.html`, export `.txt` et impression.
- Révision du document entier ou d’un passage sélectionné par `qwen2.5-coder:7b`, servi par Ollama sur la machine.
- Dictée française par Faster-Whisper, avec retouche facultative par Qwen pour nettoyer ponctuation et erreurs de transcription.
- Aucun compte ni service cloud requis pour l’édition, la révision et la dictée. Les modèles peuvent nécessiter leur téléchargement initial.

Le serveur écoute uniquement sur `127.0.0.1`; il n’est pas exposé au réseau local. Les brouillons sont conservés dans le stockage du navigateur utilisé pour l’application. Utilisez **Exporter .txt** pour créer une copie indépendante.

## Configuration

Les variables `OLLAMA_MODEL`, `OLLAMA_URL`, `TEXTEDITOR_WHISPER_MODEL` et `TEXTEDITOR_PORT` permettent de changer le modèle, l’adresse d’Ollama, le modèle Whisper ou le port.
