# Architecture logicielle de Plume

## Vue d’ensemble

Plume est une application locale composée d’une interface web et d’un serveur Python. Le serveur est lié à `127.0.0.1` et expose les API utilisées par l’interface sur le port `8765` par défaut. Les opérations de rédaction et d’inférence vocale s’exécutent sur la machine; aucun serveur applicatif distant n’est requis.

```mermaid
flowchart LR
    User[Utilisateur]
    Browser[Navigateur<br/>index.html · app.css · app.js]
    Storage[(localStorage<br/>documents et préférences)]
    Plume[Serveur HTTP Python<br/>127.0.0.1:8765]
    Ollama[API Ollama<br/>127.0.0.1:11434]
    SLM[SLM configuré<br/>qwen2.5-coder:7b par défaut]
    Whisper[Faster-Whisper<br/>CPU · int8]
    Pocket[Pocket TTS<br/>local]
    QwenTTS[Qwen3-TTS<br/>local]
    ChatterboxWorker[Worker Python local<br/>port loopback éphémère]
    Chatterbox[Chatterbox Turbo / Nano<br/>venv séparé]
    KokoroWorker[Worker Python local<br/>port loopback éphémère]
    Kokoro[Kokoro-82M<br/>voix prédéfinies · venv séparé]
    VoiceFiles[(Profils et WAV<br/>%LOCALAPPDATA%\\Plume\\voices)]
    WindowsTTS[Synthèse vocale Windows<br/>Web Speech API]
    Word[python-docx<br/>import / export DOCX]

    User <--> Browser
    Browser <--> Storage
    Browser <-->|HTTP local| Plume
    Plume <-->|GET /api/tags<br/>POST /api/chat| Ollama
    Ollama --> SLM
    Plume --> Whisper
    Plume --> Pocket
    Plume --> QwenTTS
    Plume -->|HTTP loopback| ChatterboxWorker
    ChatterboxWorker --> Chatterbox
    Plume -->|HTTP loopback| KokoroWorker
    KokoroWorker --> Kokoro
    Plume <--> VoiceFiles
    Browser --> WindowsTTS
    Plume --> Word
```

Le navigateur conserve les brouillons dans `localStorage`; les échantillons et profils vocaux sont conservés séparément dans `%LOCALAPPDATA%\Plume\voices`. Les voix Windows sont utilisées directement par le navigateur. Pocket TTS, Qwen3-TTS, Chatterbox, Kokoro et Faster-Whisper peuvent télécharger leurs poids au premier usage; une fois disponibles, l’inférence est locale. Chatterbox et Kokoro sont exécutés par des workers locaux dans des environnements Python indépendants (`%LOCALAPPDATA%\Plume\chatterbox-env` et `%LOCALAPPDATA%\Plume\kokoro-env`) afin d’isoler leurs dépendances.

## Flux de rédaction et de traduction avec le SLM

La révision et la traduction partagent l’API conversationnelle d’Ollama, mais utilisent des prompts et des paramètres distincts. Le client envoie le texte au serveur Plume; le serveur valide la demande, appelle Ollama avec le nom de modèle défini par `OLLAMA_MODEL`, puis retourne le résultat au navigateur.

```mermaid
sequenceDiagram
    actor U as Utilisateur
    participant B as Navigateur (app.js)
    participant P as Plume (app.py)
    participant O as Ollama (/api/chat)
    participant M as SLM

    U->>B: Choisit Réviser ou Traduire
    B->>P: POST /api/improve ou /api/translate
    P->>P: Valide le texte et construit le prompt
    P->>O: POST /api/chat (stream=false)
    O->>M: Inférence avec OLLAMA_MODEL
    M-->>O: Texte révisé ou traduit
    O-->>P: message.content
    P-->>B: JSON { "text": "..." }
    B->>B: Remplace le document ou la sélection
    B->>Storage: Enregistre le brouillon
```

- **Révision** (`POST /api/improve`) : texte, objectif, ton et consignes optionnelles; conserve la langue et le sens demandés par le prompt de correction.
- **Traduction** (`POST /api/translate`) : texte et code de langue cible. Le code est contrôlé côté serveur; le modèle identifie la langue source et renvoie uniquement la traduction. Les cibles acceptées sont `fr`, `en`, `es`, `de`, `it`, `pt`, `nl`, `ar`, `zh-Hans`, `zh-Hant`, `ja`, `ko`, `ru`, `uk`, `hi` et `tr`.
- Les deux routes acceptent jusqu’à 40 000 caractères et retournent `{ "text": string }`. Les erreurs d’entrée, d’indisponibilité d’Ollama et de délai dépassé sont renvoyées avec un statut HTTP d’erreur.
- Les appels à Ollama utilisent `OLLAMA_URL` (défaut `http://127.0.0.1:11434`) et `OLLAMA_MODEL` (défaut `qwen2.5-coder:7b`).

## Flux de dictée et retouche facultative

La reconnaissance vocale est distincte de l’inférence SLM. Le navigateur enregistre des segments d’environ cinq secondes et les envoie à Faster-Whisper. Lorsque **Retouche IA** est activée, le texte reconnu est ensuite transmis à l’API de révision, sans bloquer l’affichage initial de la transcription.

```mermaid
sequenceDiagram
    actor U as Utilisateur
    participant B as Navigateur (MediaRecorder)
    participant P as Plume (/api/transcribe)
    participant W as Faster-Whisper local
    participant O as Ollama (/api/chat)
    participant M as SLM

    U->>B: Démarre la dictée
    loop Segments audio de 5 s
        B->>P: POST /api/transcribe (multipart audio)
        P->>W: transcribe(language=fr)
        W-->>P: Texte reconnu
        P-->>B: JSON { "text": "..." }
        B->>B: Insère le segment dans le document
    end
    opt Retouche IA activée
        B->>P: POST /api/improve (transcription et consignes)
        P->>O: POST /api/chat
        O->>M: Correction ponctuation / erreurs manifestes
        M-->>O: Transcription retouchée
        O-->>P: message.content
        P-->>B: JSON { "text": "..." }
        B->>B: Remplace le texte si le segment est toujours présent
    end
```

Faster-Whisper est initialisé à la première demande, puis réutilisé. Le modèle est choisi par `TEXTEDITOR_WHISPER_MODEL` (défaut `base`) et fonctionne en CPU avec `compute_type=int8`. L’API de transcription accepte des uploads jusqu’à 30 Mo.

## Flux de synthèse vocale

Pour Pocket TTS et Qwen3-TTS, le navigateur découpe les textes longs et demande l’audio morceau par morceau à `POST /api/speak`. Le serveur charge le moteur à la première utilisation et garde en mémoire les moteurs et états/prompts vocaux réutilisables. Pour Chatterbox, Plume démarre le worker isolé à la première demande; celui-ci charge Turbo ou Nano à la première synthèse, conserve le modèle actif et reçoit les segments via un port loopback attribué dynamiquement. Un seul des deux modèles Chatterbox reste chargé à la fois. Pour Kokoro, un autre worker isolé partage un unique modèle 82M entre les pipelines de langue et garde en mémoire les voix prédéfinies chargées. Pour une voix française Windows, le navigateur utilise directement `speechSynthesis` sans passer par l’API Plume.

```mermaid
sequenceDiagram
    actor U as Utilisateur
    participant B as Navigateur
    participant P as Plume (/api/speak)
    participant T as Pocket TTS ou Qwen3-TTS
    participant W as Worker Chatterbox isolé
    participant C as Chatterbox Turbo ou Nano
    participant KW as Worker Kokoro isolé
    participant K as Kokoro-82M
    participant V as Profils vocaux locaux

    U->>B: Choisit une voix et lance la lecture
    alt Voix système Windows
        B->>B: SpeechSynthesisUtterance via speechSynthesis
    else Pocket TTS ou Qwen3-TTS
        loop Chaque segment de texte
            B->>P: POST /api/speak (text, voice_id, tts_model)
            P->>V: Lit le profil et l’échantillon WAV
            P->>T: Génère l’audio local
            T-->>P: Audio WAV
            P-->>B: audio/wav
            B->>B: Lit le segment et précharge le suivant
        end
    else Chatterbox Turbo ou Nano
        loop Chaque segment de texte
            B->>P: POST /api/speak (text, voice_id, tts_model)
            P->>V: Vérifie le profil et l’échantillon WAV (> 5 s)
            P->>W: POST /speak (text, voice_id, model)
            W->>C: Génère avec l’échantillon vocal
            C-->>W: Audio WAV
            W-->>P: Audio WAV
            P-->>B: audio/wav
            B->>B: Lit le segment et précharge le suivant
        end
    else Kokoro-82M
        loop Chaque segment de texte
            B->>P: POST /api/speak (text, voice_id, tts_model=kokoro)
            P->>KW: POST /speak (text, voice_id prédéfini)
            KW->>K: Synthétise dans la langue de la voix
            K-->>KW: Segment audio
            KW-->>P: Audio WAV
            P-->>B: audio/wav
            B->>B: Lit le segment et précharge le suivant
        end
    end
```

Les moteurs admis par `/api/speak` sont `pocket`, `qwen`, `chatterbox-turbo`, `chatterbox-nano` et `kokoro`; le texte est limité à 5 000 caractères par requête. Les profils contiennent le nom et la transcription éventuelle; Qwen3-TTS requiert cette transcription, tandis que Pocket TTS et Chatterbox exploitent l’échantillon audio. Chatterbox prend en charge l’anglais uniquement et exige une référence de plus de 5 secondes. Kokoro utilise des voix prédéfinies (français, anglais, espagnol, hindi, italien et portugais brésilien), sans cloner les profils enregistrés. Ses voix et celles de Chatterbox sont téléchargées au premier usage. Les workers loopback ne sont lancés qu’à la demande et s’arrêtent avec Plume.

## API HTTP Plume

Les routes sont implémentées par `EditorHandler` dans `app.py`; les réponses JSON utilisent `application/json; charset=utf-8`.

| Méthode et route | Fonction | Entrée / sortie principale |
| --- | --- | --- |
| `GET /` | Interface | Sert `index.html`. |
| `GET /app.css`, `GET /app.js` | Ressources web | Sert les fichiers statiques. |
| `GET /api/status` | État des dépendances | Disponibilité d’Ollama, présence du modèle et des moteurs Whisper/TTS; Chatterbox et Kokoro sont détectés via leurs environnements isolés. |
| `GET /api/voices` | Liste des voix locales | JSON contenant les identifiants et noms des profils. |
| `GET /api/kokoro-voices` | Liste des voix prédéfinies | Identifiants, noms et langues des voix intégrées à Kokoro. |
| `POST /api/improve` | Révision par le SLM | JSON `{text, goal, tone, instructions}` → `{text}`. |
| `POST /api/translate` | Traduction par le SLM | JSON `{text, language}` → `{text}`. |
| `POST /api/transcribe` | Dictée | Multipart `audio` → `{text}`. |
| `POST /api/speak` | Synthèse vocale locale | JSON `{text, voice_id, tts_model}` → audio WAV. |
| `GET /health` (worker) | Santé du worker Chatterbox | Disponible uniquement sur le port loopback dynamique du worker. |
| `POST /speak` (worker) | Synthèse isolée Chatterbox | JSON `{text, voice_id, model}` → audio WAV, limité au loopback. |
| `GET /health` (worker Kokoro) | Santé du worker Kokoro | Disponible uniquement sur le port loopback dynamique du worker. |
| `POST /speak` (worker Kokoro) | Synthèse isolée Kokoro | JSON `{text, voice_id}` → audio WAV, limité au loopback. |
| `POST /api/voices` | Enregistrement d’une voix | Multipart `name`, `transcript`, `consent`, `audio` → `{id, name}`. |
| `DELETE /api/voices/{id}` | Suppression d’une voix locale | Supprime le profil et le WAV correspondants. |
| `POST /api/import/docx` | Import Word | Multipart `file` → `{content}` HTML assaini côté client. |
| `POST /api/export/docx` | Export Word | JSON `{title, content}` → fichier `.docx`. |
| `POST /api/quit` | Arrêt de Plume | Répond puis arrête le serveur. |

Le stockage des documents de travail est géré côté navigateur; les API de Plume n’offrent pas d’endpoint de synchronisation de documents.

## Démarrage et configuration

`app.py` démarre un `ThreadingHTTPServer` sur `127.0.0.1`. Le port par défaut est `8765`. Les variables d’environnement suivantes modifient la configuration :

| Variable | Valeur par défaut | Usage |
| --- | --- | --- |
| `TEXTEDITOR_PORT` | `8765` | Port HTTP local de Plume. |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Adresse de l’API Ollama. |
| `OLLAMA_MODEL` | `qwen2.5-coder:7b` | Modèle utilisé pour la révision, la traduction et la retouche de dictée. |
| `TEXTEDITOR_WHISPER_MODEL` | `base` | Modèle Faster-Whisper utilisé pour la dictée française. |

Ollama doit être démarré et le modèle configuré doit être installé. `GET /api/status` vérifie Ollama via `/api/tags`; les inférences passent par `/api/chat` en mode non-streaming. Les erreurs de disponibilité ou de délai sont transmises au client au lieu de renvoyer un résultat de remplacement.

## Limites de périmètre

- L’inférence SLM, la transcription, la synthèse vocale et le stockage applicatif des voix sont locaux.
- Une connexion Internet peut être nécessaire pour installer les dépendances et télécharger initialement les modèles/poids.
- Les voix Gemini répliquées par d’anciennes versions ne sont pas gérées par l’architecture actuelle; leur suppression, si nécessaire, se fait séparément dans Google AI Studio.
