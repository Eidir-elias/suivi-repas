// =====================================================================
// 1. Récupération des éléments HTML
// =====================================================================
const fenetreArticle = document.getElementById("fenetre-article");
const titreFormulaire = document.getElementById("titre-formulaire");
const btnValiderArticle = document.getElementById("btn-valider-article");
const btnSupprimerArticle = document.getElementById("btn-supprimer-article");
const selectRepas = document.getElementById("select-repas");
const btnAjouterRepas = document.getElementById("btn-ajouter-repas");
const popupInfo = document.getElementById("popup-info");

const inputAliment = document.getElementById("aliment");
const inputGrammes = document.getElementById("grammes");
const inputCalories = document.getElementById("calories");
const inputProteines = document.getElementById("proteines");
const inputPrixKg = document.getElementById("prix-kg");
const tousLesInputs = [inputAliment, inputGrammes, inputCalories, inputProteines, inputPrixKg];

const messageProduit = document.getElementById("message-produit");
const fenetreScanner = document.getElementById("fenetre-scanner");
const videoScanner = document.getElementById("video-scanner");
const texteScanner = document.getElementById("texte-scanner");
const inputCodeManuel = document.getElementById("code-manuel");

const inputPhoto = document.getElementById("input-photo");
const inputPhotoGalerie = document.getElementById("input-photo-galerie");
const fenetrePhoto = document.getElementById("fenetre-photo");
const photoGrande = document.getElementById("photo-grande");

const infoStockage = document.getElementById("info-stockage");
const inputImport = document.getElementById("input-import");

for (const input of tousLesInputs) {
    input.dataset.original = input.placeholder;
}

// Petit ✕ dans le champ "Aliment" : visible seulement s'il y a du texte
const btnEffacerAliment = document.getElementById("btn-effacer-aliment");

function mettreAJourBoutonEffacer() {
    btnEffacerAliment.classList.toggle("cache", inputAliment.value === "");
}

inputAliment.addEventListener("input", mettreAJourBoutonEffacer);

btnEffacerAliment.addEventListener("click", function () {
    inputAliment.value = "";
    codeArticle = null;
    mettreAJourBoutonEffacer();
    inputAliment.focus();
});

// =====================================================================
// 2. Données en mémoire
// =====================================================================
const repas = [];               // les repas du jour affiché
let dateCourante = new Date();  // le jour affiché
let jourReel = formaterDate(new Date()); // le vrai jour d'aujourd'hui
let repasPourPhoto = null;      // index du repas qui va recevoir une photo
const urlsPhotos = new Map();   // photoId -> adresse temporaire de l'image
const produits = [];            // "Mes produits" (gardés aussi dans la base)
const plats = [];               // "Mes plats"
let repasRecette = null;        // repas dont la recette est affichée en haut

// =====================================================================
// 3. Base de données IndexedDB (stockée dans la mémoire du téléphone)
//    - "jours"  : { date: "2026-11-25", repas: [...] }
//    - "photos" : { id: 1, blob: <image> }
// =====================================================================
let bdd = null;

function ouvrirBDD() {
    return new Promise(function (resoudre, rejeter) {
        // Version 2 : on ajoute les tables "produits" et "plats"
        // Version 3 : on ajoute la table "divers" (panier, historique des courses, réglages)
        const demande = indexedDB.open("suivi-repas", 3);
        demande.onupgradeneeded = function () {
            const base = demande.result;
            if (!base.objectStoreNames.contains("jours")) {
                base.createObjectStore("jours", { keyPath: "date" });
            }
            if (!base.objectStoreNames.contains("photos")) {
                base.createObjectStore("photos", { keyPath: "id", autoIncrement: true });
            }
            if (!base.objectStoreNames.contains("produits")) {
                base.createObjectStore("produits", { keyPath: "id", autoIncrement: true });
            }
            if (!base.objectStoreNames.contains("plats")) {
                base.createObjectStore("plats", { keyPath: "id", autoIncrement: true });
            }
            if (!base.objectStoreNames.contains("divers")) {
                base.createObjectStore("divers", { keyPath: "cle" });
            }
        };
        demande.onsuccess = () => resoudre(demande.result);
        demande.onerror = () => rejeter(demande.error);
    });
}

// Lance une opération sur une table et attend qu'elle soit vraiment écrite
function operation(table, mode, action) {
    return new Promise(function (resoudre, rejeter) {
        const transaction = bdd.transaction(table, mode);
        const requete = action(transaction.objectStore(table));
        transaction.oncomplete = () => resoudre(requete ? requete.result : undefined);
        transaction.onerror = () => rejeter(transaction.error);
        transaction.onabort = () => rejeter(transaction.error);
    });
}

const lireJour = (date) => operation("jours", "readonly", (t) => t.get(date));
const ecrireJour = (date, listeRepas) => operation("jours", "readwrite", (t) => t.put({ date: date, repas: listeRepas }));
const ajouterPhotoBDD = (blob) => operation("photos", "readwrite", (t) => t.add({ blob: blob }));
const lirePhotoBDD = (id) => operation("photos", "readonly", (t) => t.get(id));
const supprimerPhotoBDD = (id) => operation("photos", "readwrite", (t) => t.delete(id));
const lireTousLesJours = () => operation("jours", "readonly", (t) => t.getAll());
const lireToutesLesPhotos = () => operation("photos", "readonly", (t) => t.getAll());
const lireTousProduitsBDD = () => operation("produits", "readonly", (t) => t.getAll());
const ecrireProduitBDD = (produit) => operation("produits", "readwrite", (t) => t.put(produit));
const supprimerProduitBDD = (id) => operation("produits", "readwrite", (t) => t.delete(id));
const lireTousPlatsBDD = () => operation("plats", "readonly", (t) => t.getAll());
const ecrirePlatBDD = (plat) => operation("plats", "readwrite", (t) => t.put(plat));
const supprimerPlatBDD = (id) => operation("plats", "readwrite", (t) => t.delete(id));
const lireDiversBDD = (cle) => operation("divers", "readonly", (t) => t.get(cle));
const ecrireDiversBDD = (cle, valeur) => operation("divers", "readwrite", (t) => t.put({ cle: cle, valeur: valeur }));

// Un repas peut avoir plusieurs photos : "photoIds". Les anciens repas avaient un seul "photoId".
function photosDe(r) {
    if (!Array.isArray(r.photoIds)) {
        r.photoIds = r.photoId ? [r.photoId] : [];
    }
    delete r.photoId;
    return r.photoIds;
}

// Façon de compter un produit : "poids" (riz), "piece" (canette 330 g), "piece-pesee" (banane)
function uniteDe(p) {
    return (p && p.unite) || "poids";
}

function estAlaPiece(p) {
    return uniteDe(p) !== "poids";
}

function nouveauRepas(nom) {
    return { nom: nom, articles: [], photoIds: [], note: "", recette: "" };
}

// Les anciennes données (localStorage, clés "jour-...") sont copiées une seule fois
async function migrerAnciennesDonnees() {
    if (localStorage.getItem("suivi-repas-migration-faite")) {
        return;
    }
    for (let k = 0; k < localStorage.length; k++) {
        const cle = localStorage.key(k);
        if (!cle.startsWith("jour-")) {
            continue;
        }
        const date = cle.slice(5);
        const deja = await lireJour(date);
        if (deja) {
            continue;
        }
        let donnees = null;
        try {
            donnees = JSON.parse(localStorage.getItem(cle));
        } catch (e) {
            continue;
        }
        if (!Array.isArray(donnees) || donnees.length === 0) {
            continue;
        }
        // Ancien format : une simple liste d'articles -> on la met dans "repas 1"
        const listeRepas = donnees[0].articles !== undefined
            ? donnees
            : [{ nom: "repas 1", articles: donnees }];
        await ecrireJour(date, listeRepas);
    }
    // On garde les anciennes données par sécurité, on note juste que c'est fait
    localStorage.setItem("suivi-repas-migration-faite", "oui");
}

// Demande à Chrome de ne jamais effacer les données tout seul
async function protegerStockage() {
    if (navigator.storage && navigator.storage.persist) {
        try {
            await navigator.storage.persist();
        } catch (e) {
            // pas grave, on affichera juste "non protégé"
        }
    }
    await afficherInfoStockage();
}

async function afficherInfoStockage() {
    if (!navigator.storage || !navigator.storage.estimate) {
        infoStockage.textContent = "Infos de stockage indisponibles sur ce navigateur.";
        return;
    }
    const estimation = await navigator.storage.estimate();
    const protege = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    const utiliseMo = (estimation.usage / 1024 / 1024).toFixed(1);
    const dispoGo = (estimation.quota / 1024 / 1024 / 1024).toFixed(1);
    infoStockage.textContent = `${utiliseMo} Mo utilisés sur ${dispoGo} Go disponibles · `
        + (protege ? "protégé contre l'effacement automatique ✓" : "non protégé (installe l'appli)");
}

async function sauvegarder() {
    try {
        await ecrireJour(formaterDate(dateCourante), repas);
    } catch (e) {
        alert("Erreur d'enregistrement : " + e.message);
    }
}

// =====================================================================
// 4. Fonctions utilitaires (erreurs, popup, dates)
// =====================================================================
function marquerErreur(input, message) {
    input.value = "";
    if (input === inputAliment) {
        btnEffacerAliment.classList.add("cache");
    }
    input.placeholder = message;
    input.classList.add("erreur");
}

function effacerErreurs() {
    for (const input of tousLesInputs) {
        input.classList.remove("erreur");
        input.placeholder = input.dataset.original;
    }
}

function afficherPopup(evenement, texte, estRepas = false, actionSupprimer = null) {
    evenement.stopPropagation();
    const rect = evenement.currentTarget.getBoundingClientRect();

    popupInfo.textContent = texte;
    if (actionSupprimer) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn-popup-suppr";
        btn.textContent = "✕";
        btn.title = "Supprimer ce repas";
        btn.addEventListener("click", function (e) {
            e.stopPropagation();
            actionSupprimer();
        });
        popupInfo.appendChild(btn);
    }
    popupInfo.classList.toggle("popup-repas", estRepas);
    popupInfo.classList.remove("popup-cache");

    let leftPos;
    let topPos;

    if (estRepas) {
        leftPos = rect.left + (rect.width - popupInfo.offsetWidth) / 2;
        topPos = rect.bottom + 8;
        if (topPos + popupInfo.offsetHeight > window.innerHeight - 8) {
            topPos = rect.top - popupInfo.offsetHeight - 8;
        }
    } else {
        leftPos = rect.left;
        topPos = rect.top - popupInfo.offsetHeight - 8;
        if (topPos < 8) {
            topPos = rect.bottom + 8;
        }
    }

    if (leftPos + popupInfo.offsetWidth > window.innerWidth - 8) {
        leftPos = window.innerWidth - popupInfo.offsetWidth - 8;
    }

    popupInfo.style.left = Math.max(8, leftPos) + "px";
    popupInfo.style.top = Math.max(8, topPos) + "px";
}

document.addEventListener("click", function () {
    popupInfo.classList.add("popup-cache");
});

// Un clic dans la fiche du repas ne doit pas la fermer
popupInfo.addEventListener("click", (e) => e.stopPropagation());

// =====================================================================
// Fenêtres : ouverture / fermeture + bouton retour d'Android
// Chaque fenêtre ouverte ajoute une étape dans l'historique :
// le bouton retour ferme alors la fenêtre au lieu de quitter l'appli.
// =====================================================================
const pileFenetres = [];
const actionsFermeture = new Map(); // fenêtre -> ce qu'il faut faire en la fermant
let retoursAIgnorer = 0;
let entreeHistorique = false;       // une seule étape d'historique tant qu'au moins une fenêtre est ouverte
let synchroPrevue = false;

// Met l'historique en accord avec les fenêtres ouvertes (après le clic en cours,
// pour qu'une fenêtre qui se ferme et une autre qui s'ouvre ne se gênent pas)
function synchroniserHistorique() {
    if (synchroPrevue) {
        return;
    }
    synchroPrevue = true;
    setTimeout(function () {
        synchroPrevue = false;
        if (pileFenetres.length > 0 && !entreeHistorique) {
            history.pushState({ fenetre: true }, "");
            entreeHistorique = true;
        } else if (pileFenetres.length === 0 && entreeHistorique) {
            entreeHistorique = false;
            retoursAIgnorer++;
            history.back();
        }
    }, 0);
}

function ouvrirFenetre(fenetre) {
    if (!fenetre.classList.contains("cache")) {
        return; // déjà ouverte
    }
    fenetre.classList.remove("cache");
    pileFenetres.push(fenetre);
    synchroniserHistorique();
}

// Cache la fenêtre sans toucher à l'historique
function cacherFenetre(fenetre) {
    fenetre.classList.add("cache");
    const position = pileFenetres.indexOf(fenetre);
    if (position >= 0) {
        pileFenetres.splice(position, 1);
    }
    const nettoyage = actionsFermeture.get(fenetre);
    if (nettoyage) {
        nettoyage();
    }
}

// Ferme la fenêtre depuis un bouton de l'appli
function fermerFenetre(fenetre) {
    if (fenetre.classList.contains("cache")) {
        return;
    }
    cacherFenetre(fenetre);
    synchroniserHistorique();
}

// Ferme toutes les fenêtres ouvertes d'un coup
function fermerToutesLesFenetres() {
    while (pileFenetres.length > 0) {
        cacherFenetre(pileFenetres[pileFenetres.length - 1]);
    }
    synchroniserHistorique();
}

window.addEventListener("popstate", function () {
    if (retoursAIgnorer > 0) {
        retoursAIgnorer--;
        return;
    }
    // Bouton retour d'Android : il a consommé notre étape d'historique
    entreeHistorique = false;
    const fenetreDuDessus = pileFenetres[pileFenetres.length - 1];
    if (fenetreDuDessus) {
        cacherFenetre(fenetreDuDessus);
    }
    synchroniserHistorique(); // s'il reste des fenêtres, on remet une étape
});

// Clic à l'extérieur de la fiche ou de la photo : on ferme
for (const fenetre of document.querySelectorAll(".ferme-au-clic-exterieur")) {
    fenetre.addEventListener("click", function (e) {
        if (e.target === fenetre) {
            fermerFenetre(fenetre);
        }
    });
}

function formaterDate(date) {
    const annee = date.getFullYear();
    const mois = String(date.getMonth() + 1).padStart(2, "0");
    const jour = String(date.getDate()).padStart(2, "0");
    return `${annee}-${mois}-${jour}`;
}

function afficherMessageProduit(texte, type) {
    messageProduit.textContent = texte;
    messageProduit.className = "message-produit " + type;
}

// =====================================================================
// 5. Affichage
// =====================================================================
function mettreAJourSelectRepas() {
    const selectionActuelle = selectRepas.value;
    selectRepas.innerHTML = "";

    for (let m = 0; m < repas.length; m++) {
        const option = document.createElement("option");
        option.value = m;
        option.textContent = repas[m].nom;
        selectRepas.appendChild(option);
    }

    if (selectionActuelle !== "" && repas[selectionActuelle]) {
        selectRepas.value = selectionActuelle;
    }
}

// Met l'image dans la balise <img> (chargée depuis la base si besoin)
async function chargerImage(img, photoId) {
    if (!urlsPhotos.has(photoId)) {
        const photo = await lirePhotoBDD(photoId);
        if (!photo) {
            return;
        }
        urlsPhotos.set(photoId, URL.createObjectURL(photo.blob));
    }
    img.src = urlsPhotos.get(photoId);
}

// Repas ouverts (dépliés) dans le tableau. Par défaut, tous sont fermés.
const repasOuverts = new Set();

function basculerRepas(m) {
    if (repasOuverts.has(m)) {
        repasOuverts.delete(m);
    } else {
        repasOuverts.add(m);
    }
    afficher();
}

function afficher() {
    const listeArticles = document.getElementById("liste-articles");
    listeArticles.innerHTML = "";

    let totalKcal = 0;
    let totalProt = 0;
    let totalPrix = 0;

    for (let m = 0; m < repas.length; m++) {
        const articlesDuRepas = repas[m].articles;
        const ouvert = repasOuverts.has(m);

        // Totaux du repas (calculés avant l'affichage, pour la ligne résumé)
        let repasKcal = 0;
        let repasProt = 0;
        let repasPrix = 0;
        for (const a of articlesDuRepas) {
            repasKcal += (a.grammes * a.kcal100) / 100;
            repasProt += (a.grammes * a.prot100) / 100;
            repasPrix += (a.grammes * a.prixKg) / 1000;
        }
        totalKcal += repasKcal;
        totalProt += repasProt;
        totalPrix += repasPrix;

        // --- Bandeau du repas : 📷 à gauche, nom au milieu, flèche à droite
        const trBandeau = document.createElement("tr");
        const tdBandeau = document.createElement("td");
        tdBandeau.colSpan = 5;
        tdBandeau.className = "bandeau-repas couleur-" + (m % 5);
        tdBandeau.textContent = repas[m].nom;
        if (repas[m].note && repas[m].note.trim() !== "") {
            tdBandeau.textContent += " 📝";
        }
        if (repas[m].recette && repas[m].recette.trim() !== "") {
            tdBandeau.textContent += " 📖";
        }
        if (repas[m].chrono && repas[m].chrono.debut) {
            const chronoBandeau = document.createElement("span");
            chronoBandeau.className = "chrono-bandeau";
            chronoBandeau.dataset.repas = m;
            chronoBandeau.textContent = "⏱ " + formaterDuree(tempsChrono(repas[m]));
            tdBandeau.appendChild(chronoBandeau);
        }
        // Appui sur le bandeau (le nom) : fiche du repas
        tdBandeau.addEventListener("click", () => ouvrirFicheRepas(m));

        const btnPhoto = document.createElement("button");
        btnPhoto.type = "button";
        btnPhoto.className = "btn-photo-repas";
        const nbPhotos = photosDe(repas[m]).length;
        btnPhoto.textContent = nbPhotos === 0 ? "📷" : nbPhotos === 1 ? "🖼️" : "🖼️" + nbPhotos;
        btnPhoto.title = nbPhotos ? "Voir les photos" : "Prendre une photo";
        btnPhoto.addEventListener("click", function (e) {
            e.stopPropagation();
            if (photosDe(repas[m]).length > 0) {
                ouvrirGalerie({ type: "repas", m: m });
            } else {
                prendrePhoto({ type: "repas", m: m }, "camera");
            }
        });
        tdBandeau.appendChild(btnPhoto);

        // Flèche : ouvre / ferme le repas
        const fleche = document.createElement("button");
        fleche.type = "button";
        fleche.className = "fleche-repas" + (ouvert ? " ouverte" : "");
        fleche.textContent = "▼";
        fleche.setAttribute("aria-label", ouvert ? "Fermer le repas" : "Ouvrir le repas");
        fleche.addEventListener("click", function (e) {
            e.stopPropagation();
            basculerRepas(m);
        });
        tdBandeau.appendChild(fleche);

        trBandeau.appendChild(tdBandeau);
        listeArticles.appendChild(trBandeau);

        // --- Repas fermé : une seule ligne avec son total
        if (!ouvert) {
            const trResume = document.createElement("tr");
            const tdResume = document.createElement("td");
            tdResume.colSpan = 5;
            tdResume.className = "resume-repas";
            const nb = articlesDuRepas.length;
            if (nb === 0) {
                tdResume.innerHTML = '<span class="vide">Vide — ajoute un article</span>';
            } else {
                tdResume.innerHTML = '<div class="ligne-resume">'
                    + `<span class="r-kcal">${repasKcal.toFixed(0)} kcal</span>`
                    + `<span class="r-prot">${repasProt.toFixed(1)} g prot</span>`
                    + `<span class="r-prix">${repasPrix.toFixed(2)} €</span>`
                    + `<span class="r-nb">${nb} article${nb > 1 ? "s" : ""}</span>`
                    + "</div>";
            }
            tdResume.addEventListener("click", () => basculerRepas(m));
            trResume.appendChild(tdResume);
            listeArticles.appendChild(trResume);
            continue;
        }

        // --- Repas ouvert : les articles
        for (let i = 0; i < articlesDuRepas.length; i++) {
            const article = articlesDuRepas[i];
            const kcalCalculees = (article.grammes * article.kcal100) / 100;
            const protCalculees = (article.grammes * article.prot100) / 100;
            const prixCalcule = (article.grammes * article.prixKg) / 1000;

            const tr = document.createElement("tr");

            const tdNom = document.createElement("td");
            tdNom.textContent = article.nom;
            tdNom.classList.add("cellule-nom");
            tdNom.addEventListener("click", function (e) {
                e.stopPropagation();
                popupInfo.classList.add("popup-cache");
                ouvrirFiche(m, i);
            });

            const tdGrammes = document.createElement("td");
            tdGrammes.textContent = article.grammes;

            const tdKcalCalc = document.createElement("td");
            tdKcalCalc.textContent = kcalCalculees.toFixed(2);
            tdKcalCalc.classList.add("cellule-cliquable");
            tdKcalCalc.addEventListener("click", function (e) {
                afficherPopup(e, article.kcal100 + " kcal / 100 g");
            });

            const tdProtCalc = document.createElement("td");
            tdProtCalc.textContent = protCalculees.toFixed(2);
            tdProtCalc.classList.add("cellule-cliquable");
            tdProtCalc.addEventListener("click", function (e) {
                afficherPopup(e, article.prot100 + " g prot / 100 g");
            });

            const tdPrixCalc = document.createElement("td");
            tdPrixCalc.textContent = prixCalcule.toFixed(2) + " €";
            tdPrixCalc.classList.add("cellule-cliquable", "cellule-prix");
            tdPrixCalc.addEventListener("click", function (e) {
                afficherPopup(e, article.prixKg.toFixed(2) + " €/kg");
            });

            tr.append(tdNom, tdGrammes, tdKcalCalc, tdProtCalc, tdPrixCalc);
            listeArticles.appendChild(tr);
        }

    }

    document.getElementById("total-kcal").textContent = totalKcal.toFixed(2);
    document.getElementById("total-prot").textContent = totalProt.toFixed(2);
    document.getElementById("total-prix").textContent = totalPrix.toFixed(2) + " €";

    // Le même total, affiché en haut sous la date
    changerAvecAnimation("haut-kcal", String(Math.round(totalKcal)));
    changerAvecAnimation("haut-prot", totalProt.toFixed(1));
    changerAvecAnimation("haut-prix", totalPrix.toFixed(2));
}

// Change un chiffre et le fait "sauter" s'il a changé
function changerAvecAnimation(id, valeur) {
    const element = document.getElementById(id);
    if (element.textContent === valeur) {
        return;
    }
    element.textContent = valeur;
    const carte = element.parentElement;
    carte.classList.remove("saut");
    void carte.offsetWidth; // relance l'animation
    carte.classList.add("saut");
}

// =====================================================================
// 6. Fenêtre "article" : ajout ou modification
// =====================================================================
// null = on ajoute un nouvel article ; { repas: m, article: i } = on modifie celui-là
let articleEnModification = null;
let codeArticle = null; // code-barres de l'article en cours (scan ou suggestion)
let produitFormulaire = null; // produit reconnu dans le formulaire (pour les pièces)

const ligneFormPieces = document.getElementById("ligne-pieces");
const champPieces = document.getElementById("pieces");

// Affiche la ligne "Pièces" si le produit se compte à la pièce
function majPiecesFormulaire(remplirGrammes) {
    const p = produitFormulaire;
    if (!estAlaPiece(p)) {
        ligneFormPieces.classList.add("cache");
        return;
    }
    ligneFormPieces.classList.remove("cache");
    const poids = p.poidsPiece || 0;
    document.getElementById("info-pieces").textContent = poids
        ? `× ${poids} g` + (uniteDe(p) === "piece-pesee" ? " (modifie les grammes si tu as pesé)" : "")
        : "poids d'une pièce inconnu";
    if (remplirGrammes && poids) {
        inputGrammes.value = Math.round((parseFloat(champPieces.value) || 0) * poids * 10) / 10;
    }
}

function changerPieces(delta) {
    champPieces.value = Math.max(0, (parseFloat(champPieces.value) || 0) + delta);
    majPiecesFormulaire(true);
}
document.getElementById("btn-pieces-moins").addEventListener("click", () => changerPieces(-1));
document.getElementById("btn-pieces-plus").addEventListener("click", () => changerPieces(1));
champPieces.addEventListener("input", () => majPiecesFormulaire(true));

function viderFormulaire() {
    for (const input of tousLesInputs) {
        input.value = "";
    }
    codeArticle = null;
    produitFormulaire = null;
    champPieces.value = 1;
    ligneFormPieces.classList.add("cache");
    effacerErreurs();
    mettreAJourBoutonEffacer();
    messageProduit.classList.add("cache");
}

function ouvrirFormulaireAjout() {
    articleEnModification = null;
    viderFormulaire();
    titreFormulaire.textContent = "Nouvel article";
    btnValiderArticle.textContent = "✓ Ajouter";
    btnSupprimerArticle.classList.add("cache");
    ouvrirFenetre(fenetreArticle);
}

function ouvrirFormulaireModification(m, i) {
    const article = repas[m].articles[i];
    articleEnModification = { repas: m, article: i };
    viderFormulaire();
    inputAliment.value = article.nom;
    inputGrammes.value = article.grammes;
    inputCalories.value = article.kcal100;
    inputProteines.value = article.prot100;
    inputPrixKg.value = article.prixKg;
    selectRepas.value = m;
    mettreAJourBoutonEffacer();
    titreFormulaire.textContent = `Modifier l'article (${i + 1}/${repas[m].articles.length})`;
    btnValiderArticle.textContent = "✓ Enregistrer";
    btnSupprimerArticle.classList.remove("cache");
    ouvrirFenetre(fenetreArticle);
}

function fermerFormulaire() {
    fermerFenetre(fenetreArticle);
}


// Vérifie les champs et renvoie l'article, ou null s'il y a une erreur
function lireFormulaire() {
    const nomAliment = inputAliment.value;
    const grammes = parseFloat(inputGrammes.value) || 0;
    const kcal100 = parseFloat(inputCalories.value) || 0;
    const prot100 = parseFloat(inputProteines.value) || 0;
    const prixKg = parseFloat(inputPrixKg.value) || 0;

    effacerErreurs();
    let aUneErreur = false;

    if (nomAliment.trim() === "") {
        marquerErreur(inputAliment, "Donne un nom !");
        aUneErreur = true;
    }
    if (grammes <= 0) {
        marquerErreur(inputGrammes, "Mettre > 0 g !");
        aUneErreur = true;
    }
    if (inputCalories.value.trim() === "" || kcal100 < 0) {
        marquerErreur(inputCalories, "Mettre >= 0 kcal !");
        aUneErreur = true;
    }
    if (prot100 < 0) {
        marquerErreur(inputProteines, "Mettre >= 0 g !");
        aUneErreur = true;
    }
    if (prixKg < 0) {
        marquerErreur(inputPrixKg, "Mettre >= 0 € !");
        aUneErreur = true;
    }
    if (aUneErreur) {
        return null;
    }

    // 1 g de protéine = 4 kcal : si les protéines dépassent les kcal, c'est une faute de frappe
    const kcalDesProteines = prot100 * 4;
    if (kcalDesProteines > kcal100 + 5) {
        const continuer = confirm(
            `Attention : ${prot100} g de protéines donnent déjà ${kcalDesProteines} kcal, `
            + `mais tu as mis ${kcal100} kcal / 100 g. Vérifie l'étiquette.\n\nEnregistrer quand même ?`
        );
        if (!continuer) {
            return null;
        }
    }

    const article = {
        nom: nomAliment.trim(),
        grammes: grammes,
        kcal100: kcal100,
        prot100: prot100,
        prixKg: prixKg
    };
    if (codeArticle) {
        article.code = codeArticle;
    }
    if (estAlaPiece(produitFormulaire)) {
        article.pieces = parseFloat(champPieces.value) || 0;
    }
    return article;
}

// Bouton vert ✓ : ajoute ou enregistre les modifications
btnValiderArticle.addEventListener("click", async function () {
    const article = lireFormulaire();
    if (!article) {
        return;
    }
    const repasChoisi = parseInt(selectRepas.value, 10) || 0;

    // --- Mode ajout : on ajoute, on vide les champs, la fenêtre reste ouverte
    await enregistrerProduit(article, formaterDate(dateCourante));

    if (articleEnModification === null) {
        repas[repasChoisi].articles.push(article);
        await deduireDuStock(article);
        await sauvegarder();
        afficher();
        viderFormulaire();
        afficherMessageProduit(`✓ ${article.nom} ajouté à ${repas[repasChoisi].nom}. Article suivant ?`, "ok-produit");
        fenetreArticle.querySelector("#formulaire-article").scrollTop = 0;
        return;
    }

    // --- Mode modification : on enregistre puis on passe à l'article suivant du même repas
    const { repas: m, article: i } = articleEnModification;
    let suivant;
    if (m === repasChoisi) {
        repas[m].articles[i] = article;          // même repas : on remplace
        suivant = i + 1;
    } else {
        repas[m].articles.splice(i, 1);          // repas changé : on déplace
        repas[repasChoisi].articles.push(article);
        suivant = i;                             // l'article suivant a pris sa place
    }

    await sauvegarder();
    afficher();

    if (suivant < repas[m].articles.length) {
        ouvrirFormulaireModification(m, suivant);
        afficherMessageProduit(`✓ ${article.nom} enregistré. Article suivant :`, "ok-produit");
        fenetreArticle.querySelector("#formulaire-article").scrollTop = 0;
    } else {
        fermerFormulaire();                      // c'était le dernier du repas
    }
});

// Bouton rouge ✕ : supprime l'article en cours de modification
btnSupprimerArticle.addEventListener("click", async function () {
    if (articleEnModification === null) {
        return;
    }
    const { repas: m, article: i } = articleEnModification;
    if (!confirm(`Supprimer « ${repas[m].articles[i].nom} » ?`)) {
        return;
    }
    repas[m].articles.splice(i, 1);
    await sauvegarder();
    afficher();
    fermerFormulaire();
});

document.getElementById("btn-ouvrir-ajout").addEventListener("click", ouvrirFormulaireAjout);
document.getElementById("btn-annuler-article").addEventListener("click", fermerFormulaire);

// =====================================================================
// 6 bis. Fiche d'un article (clic sur son nom) : on modifie directement
// =====================================================================
const fenetreFiche = document.getElementById("fenetre-fiche");
const btnFicheConfirmer = document.getElementById("btn-fiche-confirmer");
const champsFiche = {
    nom: document.getElementById("fiche-nom"),
    grammes: document.getElementById("fiche-grammes"),
    kcal100: document.getElementById("fiche-kcal100"),
    prot100: document.getElementById("fiche-prot100"),
    prixKg: document.getElementById("fiche-prixkg")
};
let ficheOuverte = null; // { repas: m, article: i }

const ficheLignePieces = document.getElementById("fiche-ligne-pieces");
const ficheChampPieces = document.getElementById("fiche-pieces");

function produitDeLaFiche() {
    const a = repas[ficheOuverte.repas].articles[ficheOuverte.article];
    return trouverProduit(a.code, a.nom);
}

function majPiecesFiche(remplirGrammes) {
    const a = repas[ficheOuverte.repas].articles[ficheOuverte.article];
    const p = produitDeLaFiche();
    const aPieces = a.pieces !== undefined || estAlaPiece(p);
    ficheLignePieces.classList.toggle("cache", !aPieces);
    if (!aPieces) {
        return;
    }
    const poids = (p && p.poidsPiece) || 0;
    document.getElementById("fiche-info-pieces").textContent = poids ? `× ${poids} g` : "";
    if (remplirGrammes && poids) {
        champsFiche.grammes.value = Math.round((parseFloat(ficheChampPieces.value) || 0) * poids * 10) / 10;
    }
}

document.getElementById("fiche-pieces-moins").addEventListener("click", function () {
    ficheChampPieces.value = Math.max(0, (parseFloat(ficheChampPieces.value) || 0) - 1);
    majPiecesFiche(true);
    majCalculFiche();
});
document.getElementById("fiche-pieces-plus").addEventListener("click", function () {
    ficheChampPieces.value = (parseFloat(ficheChampPieces.value) || 0) + 1;
    majPiecesFiche(true);
    majCalculFiche();
});
ficheChampPieces.addEventListener("input", function () {
    majPiecesFiche(true);
    majCalculFiche();
});

function ouvrirFiche(m, i) {
    const a = repas[m].articles[i];
    ficheOuverte = { repas: m, article: i };
    const pFiche = trouverProduit(a.code, a.nom);
    ficheChampPieces.value = a.pieces !== undefined ? a.pieces
        : (pFiche && pFiche.poidsPiece ? Math.round((a.grammes / pFiche.poidsPiece) * 10) / 10 : 1);
    document.getElementById("fiche-repas").textContent = repas[m].nom + (a.code ? " · ▦ " + a.code : "");
    champsFiche.nom.value = a.nom;
    champsFiche.grammes.value = a.grammes;
    champsFiche.kcal100.value = a.kcal100;
    champsFiche.prot100.value = a.prot100;
    champsFiche.prixKg.value = a.prixKg || "";
    for (const champ of Object.values(champsFiche)) {
        champ.classList.remove("erreur");
    }
    ficheOuverte.piecesInit = parseFloat(ficheChampPieces.value) || 0;
    majPiecesFiche(false);
    majCalculFiche();
    ouvrirFenetre(fenetreFiche);
}

// Recalcule la portion et n'active "Confirmer" que si quelque chose a changé
function majCalculFiche() {
    if (!ficheOuverte) {
        return;
    }
    const a = repas[ficheOuverte.repas].articles[ficheOuverte.article];
    const g = parseFloat(champsFiche.grammes.value) || 0;
    const k = parseFloat(champsFiche.kcal100.value) || 0;
    const pr = parseFloat(champsFiche.prot100.value) || 0;
    const px = parseFloat(champsFiche.prixKg.value) || 0;
    document.getElementById("fiche-kcal").textContent = ((g * k) / 100).toFixed(0);
    document.getElementById("fiche-prot").textContent = ((g * pr) / 100).toFixed(1);
    document.getElementById("fiche-prix").textContent = ((g * px) / 1000).toFixed(2);

    const piecesAffichees = !ficheLignePieces.classList.contains("cache");
    const change = champsFiche.nom.value.trim() !== a.nom
        || g !== a.grammes || k !== a.kcal100 || pr !== a.prot100 || px !== (a.prixKg || 0)
        || (piecesAffichees && (parseFloat(ficheChampPieces.value) || 0) !== ficheOuverte.piecesInit);
    btnFicheConfirmer.disabled = !change;
}

for (const champ of Object.values(champsFiche)) {
    champ.addEventListener("input", majCalculFiche);
}

document.getElementById("btn-fermer-fiche").addEventListener("click", () => fermerFenetre(fenetreFiche));

btnFicheConfirmer.addEventListener("click", async function () {
    const { repas: m, article: i } = ficheOuverte;
    const ancien = repas[m].articles[i];
    const nom = champsFiche.nom.value.trim();
    const grammes = parseFloat(champsFiche.grammes.value) || 0;
    const kcal100 = parseFloat(champsFiche.kcal100.value);
    const prot100 = parseFloat(champsFiche.prot100.value) || 0;
    const prixKg = parseFloat(champsFiche.prixKg.value) || 0;

    let erreur = false;
    for (const [champ, faux] of [
        [champsFiche.nom, nom === ""],
        [champsFiche.grammes, grammes <= 0],
        [champsFiche.kcal100, isNaN(kcal100) || kcal100 < 0],
        [champsFiche.prot100, prot100 < 0],
        [champsFiche.prixKg, prixKg < 0]
    ]) {
        champ.classList.toggle("erreur", faux);
        erreur = erreur || faux;
    }
    if (erreur) {
        return;
    }
    if (prot100 * 4 > kcal100 + 5 && !confirm(
        `Attention : ${prot100} g de protéines donnent déjà ${prot100 * 4} kcal, `
        + `mais tu as mis ${kcal100} kcal / 100 g.\n\nEnregistrer quand même ?`)) {
        return;
    }

    await rendreAuStock(ancien);
    const article = { ...ancien, nom, grammes, kcal100, prot100, prixKg };
    if (!ficheLignePieces.classList.contains("cache")) {
        article.pieces = parseFloat(ficheChampPieces.value) || 0;
    }
    delete article.deduit;
    delete article.deduitDe;
    repas[m].articles[i] = article;
    await enregistrerProduit(article, formaterDate(dateCourante));
    await deduireDuStock(article, ancien.deduit !== undefined);
    await sauvegarder();
    afficher();
    fermerFenetre(fenetreFiche);
});

document.getElementById("btn-fiche-supprimer").addEventListener("click", async function () {
    const { repas: m, article: i } = ficheOuverte;
    if (!confirm(`Supprimer « ${repas[m].articles[i].nom} » ?`)) {
        return;
    }
    await rendreAuStock(repas[m].articles[i]);
    repas[m].articles.splice(i, 1);
    await sauvegarder();
    afficher();
    fermerFenetre(fenetreFiche);
});

// Suppression d'un repas (bouton ✕ dans la fiche du repas)
async function supprimerRepas(m) {
    if (!confirm(`Es-tu sûr de vouloir supprimer ${repas[m].nom} et tous ses articles ?`)) {
        return false;
    }
    popupInfo.classList.add("popup-cache");
    for (const a of repas[m].articles) {
        await rendreAuStock(a);
    }
    const photosASupprimer = photosDe(repas[m]).slice();
    repas.splice(m, 1);
    if (repasRecette === m) {
        fermerRecette();
    } else if (repasRecette !== null && repasRecette > m) {
        repasRecette--;
    }
    // Les repas après celui-ci remontent d'une place : on décale ceux qui étaient ouverts
    const ouverts = [...repasOuverts];
    repasOuverts.clear();
    for (const k of ouverts) {
        if (k < m) {
            repasOuverts.add(k);
        } else if (k > m) {
            repasOuverts.add(k - 1);
        }
    }
    if (repas.length === 0) {
        repas.push(nouveauRepas("repas 1"));
    }
    for (let k = 0; k < repas.length; k++) {
        repas[k].nom = "repas " + (k + 1);
    }
    await sauvegarder();
    for (const id of photosASupprimer) {
        await supprimerPhotoBDD(id);
    }
    mettreAJourSelectRepas();
    selectRepas.value = Math.min(m, repas.length - 1);
    afficher();
    return true;
}

// =====================================================================
// 6 ter. Fiche d'un repas : total, chronomètre, notes, suppression
// =====================================================================
const fenetreRepas = document.getElementById("fenetre-repas");
const champNote = document.getElementById("fr-note");
let repasFiche = null;
let minuteurNote = null;

function tempsChrono(r) {
    const c = r.chrono;
    if (!c) {
        return 0;
    }
    return c.total + (c.debut ? Date.now() - c.debut : 0);
}

function formaterDuree(ms) {
    const secondes = Math.floor(ms / 1000);
    const h = Math.floor(secondes / 3600);
    const m = String(Math.floor((secondes % 3600) / 60)).padStart(2, "0");
    const sec = String(secondes % 60).padStart(2, "0");
    return h > 0 ? `${h}:${m}:${sec}` : `${m}:${sec}`;
}

function dureeLisible(ms) {
    const minutes = Math.round(ms / 60000);
    if (minutes === 0) {
        return "moins d'1 min";
    }
    if (minutes < 60) {
        return minutes + " min";
    }
    return Math.floor(minutes / 60) + " h " + String(minutes % 60).padStart(2, "0");
}

function ouvrirFicheRepas(m) {
    popupInfo.classList.add("popup-cache");
    repasFiche = m;
    remplirFicheRepas();
    ouvrirFenetre(fenetreRepas);
}

function remplirFicheRepas() {
    const r = repas[repasFiche];
    let kcal = 0;
    let prot = 0;
    let prix = 0;
    for (const a of r.articles) {
        kcal += (a.grammes * a.kcal100) / 100;
        prot += (a.grammes * a.prot100) / 100;
        prix += (a.grammes * a.prixKg) / 1000;
    }
    document.getElementById("fr-titre").textContent = r.nom;
    document.getElementById("fr-kcal").textContent = kcal.toFixed(0);
    document.getElementById("fr-prot").textContent = prot.toFixed(1);
    document.getElementById("fr-prix").textContent = prix.toFixed(2);
    document.getElementById("fr-nb").textContent = r.articles.length;
    champNote.value = r.note || "";
    majChronoFiche();
}

function majChronoFiche() {
    const r = repas[repasFiche];
    const c = r.chrono || { total: 0, debut: null, termine: false };
    const enCours = Boolean(c.debut);
    const aDuTemps = c.total > 0 || enCours;

    document.getElementById("fr-chrono-temps").textContent = formaterDuree(tempsChrono(r));
    document.getElementById("fr-chrono-temps").classList.toggle("en-cours", enCours);
    document.getElementById("fr-chrono-etat").textContent =
        enCours ? "En cours…" : c.termine ? "Terminé ✓" : aDuTemps ? "En pause" : "Pas encore démarré";

    const demarrer = document.getElementById("btn-chrono-demarrer");
    demarrer.textContent = aDuTemps ? "▶ Reprendre" : "▶ Démarrer";
    demarrer.classList.toggle("cache", enCours);
    document.getElementById("btn-chrono-pause").classList.toggle("cache", !enCours);
    document.getElementById("btn-chrono-terminer").classList.toggle("cache", !aDuTemps || c.termine);
    document.getElementById("btn-chrono-reset").classList.toggle("cache", !aDuTemps || enCours);
}

async function changerChrono(action) {
    const r = repas[repasFiche];
    if (!r.chrono) {
        r.chrono = { total: 0, debut: null, termine: false };
    }
    const c = r.chrono;
    if (action === "demarrer") {
        c.debut = Date.now();
        c.termine = false;
    } else if (action === "pause" || action === "terminer") {
        if (c.debut) {
            c.total += Date.now() - c.debut;
            c.debut = null;
        }
        c.termine = action === "terminer";
    } else if (action === "reset") {
        if (!confirm("Remettre le chronomètre à zéro ?")) {
            return;
        }
        r.chrono = null;
    }
    await sauvegarder();
    // Repas fait à partir d'un plat : on retient son temps de cuisine
    if (action === "terminer" && r.platId !== undefined && r.platId !== null) {
        const plat = plats.find((x) => x.id === r.platId);
        if (plat) {
            plat.dernierTemps = tempsChrono(r);
            await ecrirePlatBDD(plat);
        }
    }
    majChronoFiche();
    afficher();
}

document.getElementById("btn-chrono-demarrer").addEventListener("click", () => changerChrono("demarrer"));
document.getElementById("btn-chrono-pause").addEventListener("click", () => changerChrono("pause"));
document.getElementById("btn-chrono-terminer").addEventListener("click", () => changerChrono("terminer"));
document.getElementById("btn-chrono-reset").addEventListener("click", () => changerChrono("reset"));

// Toutes les secondes : on met à jour les chronos qui tournent
setInterval(function () {
    if (repasFiche !== null && !fenetreRepas.classList.contains("cache") && repas[repasFiche]) {
        document.getElementById("fr-chrono-temps").textContent = formaterDuree(tempsChrono(repas[repasFiche]));
    }
    for (const span of document.querySelectorAll(".chrono-bandeau")) {
        const r = repas[span.dataset.repas];
        if (r) {
            span.textContent = "⏱ " + formaterDuree(tempsChrono(r));
        }
    }
}, 1000);

// La note est enregistrée pendant qu'on écrit
champNote.addEventListener("input", function () {
    if (repasFiche === null || !repas[repasFiche]) {
        return;
    }
    repas[repasFiche].note = champNote.value;
    clearTimeout(minuteurNote);
    minuteurNote = setTimeout(sauvegarder, 500);
});

actionsFermeture.set(fenetreRepas, function () {
    clearTimeout(minuteurNote);
    sauvegarder();
    afficher();
    repasFiche = null;
});

document.getElementById("btn-fermer-fiche-repas").addEventListener("click", () => fermerFenetre(fenetreRepas));

document.getElementById("btn-supprimer-repas").addEventListener("click", async function () {
    const m = repasFiche;
    clearTimeout(minuteurNote);
    if (await supprimerRepas(m)) {
        repasFiche = null;
        fermerFenetre(fenetreRepas);
    }
});

// =====================================================================
// 6 quater. Suggestions pendant qu'on écrit le nom d'un aliment
// =====================================================================
const boiteSuggestions = document.getElementById("suggestions");

function simplifier(texte) {
    return String(texte || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
}

// Produits dont le nom commence par / contient le texte (6 au maximum)
function chercherProduits(texte, exclureExact) {
    const recherche = simplifier(texte);
    if (recherche === "") {
        return [];
    }
    const debutMot = [];
    const contient = [];
    for (const p of produits) {
        const cle = simplifier(p.nom);
        if (exclureExact && cle === recherche) {
            continue;
        }
        if (cle.startsWith(recherche)) {
            debutMot.push(p);
        } else if (cle.includes(recherche)) {
            contient.push(p);
        }
    }
    return debutMot.concat(contient).slice(0, 6);
}

// Remplit une boîte de suggestions ; "choisir" est appelé avec le produit choisi
function remplirSuggestions(boite, liste, choisir) {
    boite.innerHTML = "";
    if (liste.length === 0) {
        boite.classList.add("cache");
        return;
    }
    for (const p of liste) {
        const bouton = document.createElement("button");
        bouton.type = "button";
        bouton.className = "suggestion";
        const nom = document.createElement("strong");
        nom.textContent = p.nom;
        const details = document.createElement("small");
        details.textContent = `${p.kcal100 ?? "?"} kcal · ${p.prot100 ?? "?"} g prot`;
        bouton.append(nom, details);
        // pointerdown : avant que le champ perde le focus
        bouton.addEventListener("pointerdown", function (e) {
            e.preventDefault();
            choisir(p);
        });
        boite.appendChild(bouton);
    }
    boite.classList.remove("cache");
}

function cacherSuggestions() {
    boiteSuggestions.classList.add("cache");
    boiteSuggestions.innerHTML = "";
}

function afficherSuggestions() {
    remplirSuggestions(boiteSuggestions, chercherProduits(inputAliment.value, true), choisirSuggestion);
}

function choisirSuggestion(v) {
    effacerErreurs();
    codeArticle = v.code || null;
    produitFormulaire = v;
    inputAliment.value = v.nom;
    inputCalories.value = v.kcal100 ?? "";
    inputProteines.value = v.prot100 ?? "";
    inputPrixKg.value = v.prixKg ? v.prixKg : "";
    mettreAJourBoutonEffacer();
    cacherSuggestions();
    champPieces.value = 1;
    majPiecesFormulaire(true);
    if (!estAlaPiece(v) || uniteDe(v) === "piece-pesee" || !v.poidsPiece) {
        inputGrammes.focus(); // les grammes restent à remplir (ou à corriger après la pesée)
    }
}

inputAliment.addEventListener("input", function () {
    codeArticle = null; // le nom a été changé à la main
    produitFormulaire = trouverProduit(null, inputAliment.value);
    majPiecesFormulaire(true);
    afficherSuggestions();
});
inputAliment.addEventListener("focus", afficherSuggestions);
inputAliment.addEventListener("blur", () => setTimeout(function () {
    if (document.activeElement !== inputAliment) {
        cacherSuggestions();
    }
}, 150));
actionsFermeture.set(fenetreArticle, function () {
    articleEnModification = null;
    cacherSuggestions();
});

// =====================================================================
// 6 quinquies. Remplir un repas avec le texte du projet Claude
// Format : "#SUIVI-REPAS titre" puis "aliment ; grammes ; kcal/100g ; prot/100g ; prix/kg"
// =====================================================================
const fenetreImportRepas = document.getElementById("fenetre-import-repas");
const texteImportRepas = document.getElementById("texte-import-repas");
const selectRepasImport = document.getElementById("select-repas-import");
const messageImportRepas = document.getElementById("message-import-repas");

function lireNombre(texte) {
    return parseFloat(String(texte).replace(",", ".").replace(/[^0-9.\-]/g, ""));
}

function analyserTexteClaude(texte) {
    const blocs = [];
    let courant = null;
    let ignorees = 0;
    const lignesRecette = []; // tout le texte qui n'est pas un aliment = la recette

    for (let ligne of texte.split(/\r?\n/)) {
        ligne = ligne.trim();
        if (ligne === "") {
            lignesRecette.push("");
            continue;
        }
        if (ligne.startsWith("```")) {
            continue;
        }
        const entete = ligne.match(/^#*\s*SUIVI-REPAS\s*:?\s*(.*)$/i);
        if (entete) {
            courant = { titre: entete[1].trim(), articles: [] };
            blocs.push(courant);
            continue;
        }
        let morceaux;
        if (ligne.includes(";")) {
            morceaux = ligne.split(";");
        } else if (ligne.includes("|")) {
            morceaux = ligne.split("|");
        } else {
            lignesRecette.push(ligne); // phrase normale : elle fait partie de la recette
            continue;
        }
        morceaux = morceaux.map((x) => x.trim());
        if (morceaux[0] === "") {
            morceaux.shift(); // tableau markdown "| a | b |"
        }
        if (morceaux[morceaux.length - 1] === "") {
            morceaux.pop();
        }
        if (!/\d/.test(ligne) || morceaux.length < 4) {
            continue; // ligne d'en-tête ou de séparation
        }
        const nom = morceaux[0].replace(/^[-*•]\s*/, "");
        const grammes = lireNombre(morceaux[1]);
        const kcal100 = lireNombre(morceaux[2]);
        const prot100 = lireNombre(morceaux[3]);
        const prixKg = morceaux.length > 4 ? lireNombre(morceaux[4]) : 0;

        if (nom === "" || isNaN(grammes) || grammes <= 0 || isNaN(kcal100) || isNaN(prot100)) {
            ignorees++;
            continue;
        }
        if (!courant) {
            courant = { titre: "", articles: [] };
            blocs.push(courant);
        }
        courant.articles.push({
            nom: nom,
            grammes: grammes,
            kcal100: kcal100,
            prot100: prot100,
            prixKg: isNaN(prixKg) ? 0 : prixKg
        });
    }
    const recette = lignesRecette.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    return { blocs: blocs.filter((b) => b.articles.length > 0), ignorees: ignorees, recette: recette };
}

function ouvrirImportRepas(repasChoisi = null) {
    selectRepasImport.innerHTML = "";
    const nouveau = document.createElement("option");
    nouveau.value = "nouveau";
    nouveau.textContent = "➕ Un nouveau repas";
    selectRepasImport.appendChild(nouveau);
    for (let m = 0; m < repas.length; m++) {
        const option = document.createElement("option");
        option.value = m;
        option.textContent = repas[m].nom + (repas[m].articles.length ? ` (${repas[m].articles.length} articles)` : " (vide)");
        selectRepasImport.appendChild(option);
    }
    // Si le dernier repas est vide, on le propose par défaut
    const dernier = repas.length - 1;
    selectRepasImport.value = repasChoisi !== null
        ? String(repasChoisi)
        : repas[dernier] && repas[dernier].articles.length === 0 ? String(dernier) : "nouveau";
    texteImportRepas.value = "";
    messageImportRepas.classList.add("cache");
    ouvrirFenetre(fenetreImportRepas);
}

function messageImport(texte, type) {
    messageImportRepas.textContent = texte;
    messageImportRepas.className = "message-produit " + type;
}

// Le bouton est dans la fiche d'un repas : le texte de Claude ira dans CE repas
// ---- "Utiliser un plat" depuis la fiche d'un repas
// Les articles du plat sont ajoutés APRÈS ceux déjà présents dans le repas
const fenetreChoixPlat = document.getElementById("fenetre-choix-plat");
const rechercheChoixPlat = document.getElementById("recherche-choix-plat");
let repasPourPlat = null;

function ouvrirChoixPlat(m) {
    repasPourPlat = m;
    document.getElementById("choix-plat-titre").textContent = "🍲 Plat pour " + repas[m].nom;
    rechercheChoixPlat.value = "";
    afficherChoixPlat();
    ouvrirFenetre(fenetreChoixPlat);
}

function afficherChoixPlat() {
    const liste = document.getElementById("liste-choix-plat");
    liste.innerHTML = "";
    const recherche = simplifier(rechercheChoixPlat.value);
    const tries = plats
        .filter((pl) => recherche === "" || simplifier(pl.nom).includes(recherche))
        .sort((a, b) => simplifier(a.nom).localeCompare(simplifier(b.nom), "fr"));
    if (tries.length === 0) {
        const vide = document.createElement("p");
        vide.className = "aide vide-centre";
        vide.textContent = plats.length === 0
            ? "Tu n'as pas encore de plat. Crée-en un dans ☰ → 🍲 Mes plats, ou avec « Enregistrer comme plat »."
            : "Aucun plat trouvé.";
        liste.appendChild(vide);
        return;
    }
    for (const plat of tries) {
        const ligne = document.createElement("button");
        ligne.type = "button";
        ligne.className = "ligne-produit";
        const vignette = document.createElement("span");
        vignette.className = "vignette";
        vignette.textContent = "🍲";
        const texte = document.createElement("span");
        texte.className = "texte-produit";
        const nom = document.createElement("strong");
        nom.textContent = plat.nom + (plat.recette ? " 📖" : "") + (plat.photoIds && plat.photoIds.length ? " 🖼️" : "");
        const details = document.createElement("small");
        details.textContent = `${plat.ingredients.length} ingrédient(s) · ` + totaux(plat.ingredients.map(valeursActuelles));
        texte.append(nom, details);
        ligne.append(vignette, texte);
        ligne.addEventListener("click", function () {
            const m = repasPourPlat;
            fermerFenetre(fenetreChoixPlat);
            // Même fenêtre que "Utiliser" : on peut ajuster les grammes avant d'ajouter
            ouvrirAjoutIngredients(plat.nom, plat.ingredients, plat.recette || "", plat.id, m);
        });
        liste.appendChild(ligne);
    }
}

rechercheChoixPlat.addEventListener("input", afficherChoixPlat);
document.getElementById("btn-fermer-choix-plat").addEventListener("click", () => fermerFenetre(fenetreChoixPlat));
document.getElementById("btn-fr-utiliser-plat").addEventListener("click", function () {
    const m = repasFiche;
    fermerFenetre(fenetreRepas);
    ouvrirChoixPlat(m);
});

document.getElementById("btn-fr-claude").addEventListener("click", function () {
    const m = repasFiche;
    fermerFenetre(fenetreRepas);
    ouvrirImportRepas(m);
});
document.getElementById("btn-annuler-import-repas").addEventListener("click", () => fermerFenetre(fenetreImportRepas));
document.getElementById("btn-fermer-import-repas").addEventListener("click", () => fermerFenetre(fenetreImportRepas));

document.getElementById("btn-coller-import-repas").addEventListener("click", async function () {
    try {
        texteImportRepas.value = await navigator.clipboard.readText();
    } catch (e) {
        messageImport("Collage automatique refusé : appuie longuement dans la case puis « Coller ».", "erreur-produit");
    }
});

const inputFichierImportRepas = document.getElementById("input-fichier-import-repas");
document.getElementById("btn-fichier-import-repas").addEventListener("click", function () {
    inputFichierImportRepas.value = "";
    inputFichierImportRepas.click();
});
inputFichierImportRepas.addEventListener("change", async function () {
    const fichier = inputFichierImportRepas.files[0];
    if (fichier) {
        texteImportRepas.value = await fichier.text();
    }
});

document.getElementById("btn-valider-import-repas").addEventListener("click", async function () {
    const { blocs, ignorees, recette } = analyserTexteClaude(texteImportRepas.value);
    if (blocs.length === 0) {
        messageImport("Aucune ligne lisible. Format attendu : aliment ; grammes ; kcal/100 g ; prot/100 g ; prix/kg", "erreur-produit");
        return;
    }

    const destination = selectRepasImport.value;
    const date = formaterDate(dateCourante);
    let nbArticles = 0;
    let premierRepas = null;

    for (const bloc of blocs) {
        let m;
        if (destination === "nouveau") {
            repas.push(nouveauRepas("repas " + (repas.length + 1)));
            m = repas.length - 1;
        } else {
            m = parseInt(destination, 10);
        }
        if (premierRepas === null) {
            premierRepas = m;
        }
        for (const a of bloc.articles) {
            repas[m].articles.push(a);
            await enregistrerProduit(a, date);
            await deduireDuStock(a);
            nbArticles++;
        }
        if (bloc.titre) {
            const note = repas[m].note || "";
            repas[m].note = note ? note + "\n" + bloc.titre : bloc.titre;
        }
        repasOuverts.add(m);
    }

    if (recette) {
        const ancienne = repas[premierRepas].recette || "";
        repas[premierRepas].recette = ancienne ? ancienne + "\n\n" + recette : recette;
    }

    await sauvegarder();
    mettreAJourSelectRepas();
    selectRepas.value = premierRepas;
    afficher();
    fermerFenetre(fenetreImportRepas);
    if (recette) {
        ouvrirRecette(premierRepas);
    }
    alert(`✓ ${nbArticles} aliment(s) ajouté(s)`
        + (ignorees ? `\n${ignorees} ligne(s) ignorée(s) car incomplète(s).` : "")
        + "\nVérifie les grammes : tu peux tout modifier en appuyant sur le nom d'un aliment.");
});

// =====================================================================
// 6 sexies. Mes produits
// Clé d'un produit : le code-barres en priorité, sinon le nom
// =====================================================================
function produitParId(id) {
    return produits.find((p) => p.id === id) || null;
}

function trouverProduit(code, nom) {
    if (code) {
        const parCode = produits.find((p) => p.code === code);
        if (parCode) {
            return parCode;
        }
    }
    const cle = simplifier(nom);
    return produits.find((p) => simplifier(p.nom) === cle) || null;
}

async function sauverProduit(p) {
    if (p.id === undefined || p.id === null) {
        delete p.id;
    }
    p.id = await ecrireProduitBDD(p);
}

// Appelé à chaque article ajouté ou modifié : crée ou met à jour le produit (avec le prix)
async function enregistrerProduit(article, date) {
    let p = trouverProduit(article.code, article.nom);
    if (p) {
        if (article.code && !p.code) {
            p.code = article.code;
        }
        if (!p.maj || p.maj <= date) {
            p.kcal100 = article.kcal100;
            p.prot100 = article.prot100;
            if (article.prixKg > 0) {
                p.prixKg = article.prixKg;
            }
            p.maj = date;
        }
    } else {
        p = {
            nom: article.nom,
            code: article.code || null,
            kcal100: article.kcal100,
            prot100: article.prot100,
            prixKg: article.prixKg || 0,
            photoId: null,
            maj: date
        };
        produits.push(p);
    }
    await sauverProduit(p);
    return p;
}

async function chargerProduits() {
    produits.length = 0;
    produits.push(...await lireTousProduitsBDD());
    // Première fois : on crée la liste à partir de tout l'historique
    if (produits.length === 0 && !localStorage.getItem("suivi-repas-produits-crees")) {
        const jours = (await lireTousLesJours()).sort((a, b) => a.date.localeCompare(b.date));
        for (const jour of jours) {
            for (const r of jour.repas || []) {
                for (const art of r.articles || []) {
                    await enregistrerProduit(art, jour.date);
                }
            }
        }
        localStorage.setItem("suivi-repas-produits-crees", "oui");
    }
}

// ---- Liste A → Z
const fenetreProduits = document.getElementById("fenetre-produits");
const rechercheProduits = document.getElementById("recherche-produits");

function ouvrirListeProduits() {
    rechercheProduits.value = "";
    afficherListeProduits();
    ouvrirFenetre(fenetreProduits);
}

function afficherListeProduits() {
    const liste = document.getElementById("liste-produits");
    liste.innerHTML = "";
    const recherche = simplifier(rechercheProduits.value);
    const tries = produits
        .filter((p) => recherche === "" || simplifier(p.nom).includes(recherche))
        .sort((a, b) => simplifier(a.nom).localeCompare(simplifier(b.nom), "fr"));

    if (tries.length === 0) {
        const vide = document.createElement("p");
        vide.className = "aide";
        vide.textContent = produits.length === 0 ? "Aucun produit pour l'instant." : "Aucun produit trouvé.";
        liste.appendChild(vide);
        return;
    }

    let lettreCourante = "";
    for (const p of tries) {
        const lettre = (simplifier(p.nom)[0] || "#").toUpperCase();
        if (lettre !== lettreCourante) {
            lettreCourante = lettre;
            const titre = document.createElement("p");
            titre.className = "lettre-liste";
            titre.textContent = lettre;
            liste.appendChild(titre);
        }
        const ligne = document.createElement("button");
        ligne.type = "button";
        ligne.className = "ligne-produit";

        const vignette = document.createElement("span");
        vignette.className = "vignette";
        if (p.photoId) {
            const img = document.createElement("img");
            img.alt = "";
            chargerImage(img, p.photoId);
            vignette.appendChild(img);
        } else {
            vignette.textContent = "🥫";
        }

        const texte = document.createElement("span");
        texte.className = "texte-produit";
        const nom = document.createElement("strong");
        nom.textContent = p.nom;
        const details = document.createElement("small");
        details.textContent = `${p.kcal100 ?? "?"} kcal · ${p.prot100 ?? "?"} g prot · ${(p.prixKg || 0).toFixed(2)} €/kg`
            + (p.code ? " · ▦" : "");
        texte.append(nom, details);

        ligne.append(vignette, texte);
        ligne.addEventListener("click", () => ouvrirFicheProduit(p.id));
        liste.appendChild(ligne);
    }
}

rechercheProduits.addEventListener("input", afficherListeProduits);
document.getElementById("btn-fermer-produits").addEventListener("click", () => fermerFenetre(fenetreProduits));
document.getElementById("btn-nouveau-produit").addEventListener("click", () => ouvrirFicheProduit(null));

// ---- Fiche d'un produit
const fenetreProduit = document.getElementById("fenetre-produit");
const btnProduitConfirmer = document.getElementById("btn-produit-confirmer");
const champsProduit = {
    nom: document.getElementById("produit-nom"),
    kcal100: document.getElementById("produit-kcal100"),
    prot100: document.getElementById("produit-prot100"),
    prixKg: document.getElementById("produit-prixkg")
};
let produitOuvert = null;   // le produit affiché (ou un nouveau, pas encore enregistré)
let codeFicheProduit = null;
let uniteFicheProduit = "poids";
let photoEnAttente = null;     // photo prise avant d'avoir enregistré un nouveau produit
let apresCreationProduit = null; // ce qu'on fait après avoir créé un produit (ex : l'ajouter au stock)
const champPoidsPiece = document.getElementById("produit-poids-piece");
const champDechet = document.getElementById("produit-dechet");
const boiteExistants = document.getElementById("produit-existants");

function ouvrirFicheProduit(id, apres = null) {
    apresCreationProduit = apres;
    produitOuvert = id === null
        ? { nom: "", code: null, kcal100: "", prot100: "", prixKg: "", photoId: null, nouveau: true }
        : produitParId(id);
    codeFicheProduit = produitOuvert.code;
    uniteFicheProduit = uniteDe(produitOuvert);
    champPoidsPiece.value = produitOuvert.poidsPiece || "";
    champDechet.value = produitOuvert.dechet || "";
    if (photoEnAttente) {
        URL.revokeObjectURL(photoEnAttente.url);
        photoEnAttente = null;
    }
    cacherBoite(boiteExistants);
    majUniteProduit();
    champsProduit.nom.value = produitOuvert.nom;
    champsProduit.kcal100.value = produitOuvert.kcal100;
    champsProduit.prot100.value = produitOuvert.prot100;
    champsProduit.prixKg.value = produitOuvert.prixKg || "";
    for (const champ of Object.values(champsProduit)) {
        champ.classList.remove("erreur");
    }
    document.getElementById("message-fiche-produit").classList.add("cache");
    document.getElementById("zone-fusion").classList.add("cache");
    for (const idBouton of ["btn-produit-ajouter-repas", "btn-produit-fusionner", "btn-produit-supprimer"]) {
        document.getElementById(idBouton).classList.toggle("cache", Boolean(produitOuvert.nouveau));
    }
    afficherCodeProduit();
    majPhotoProduit();
    majBoutonProduit();
    ouvrirFenetre(fenetreProduit);
    if (produitOuvert.nouveau) {
        champsProduit.nom.focus();
    }
}

function afficherCodeProduit() {
    document.getElementById("produit-code").textContent = codeFicheProduit
        ? "▦ Code-barres : " + codeFicheProduit
        : "Pas de code-barres (le nom sert de clé)";
}

function majPhotoProduit() {
    if (!produitOuvert) {
        return;
    }
    const img = document.getElementById("produit-photo");
    const sansPhoto = document.getElementById("produit-sans-photo");
    if (photoEnAttente) {
        img.src = photoEnAttente.url;
        img.classList.remove("cache");
        sansPhoto.classList.add("cache");
    } else if (produitOuvert.photoId) {
        chargerImage(img, produitOuvert.photoId);
        img.classList.remove("cache");
        sansPhoto.classList.add("cache");
    } else {
        img.classList.add("cache");
        sansPhoto.classList.remove("cache");
    }
}

function majBoutonProduit() {
    const p = produitOuvert;
    const change = champsProduit.nom.value.trim() !== p.nom
        || String(champsProduit.kcal100.value) !== String(p.kcal100)
        || String(champsProduit.prot100.value) !== String(p.prot100)
        || (parseFloat(champsProduit.prixKg.value) || 0) !== (parseFloat(p.prixKg) || 0)
        || codeFicheProduit !== p.code
        || uniteFicheProduit !== uniteDe(p)
        || (parseFloat(champPoidsPiece.value) || 0) !== (p.poidsPiece || 0)
        || (parseFloat(champDechet.value) || 0) !== (p.dechet || 0)
        || Boolean(photoEnAttente);
    btnProduitConfirmer.disabled = !change;
}

// Les 3 façons de compter : on montre les bonnes cases
function majUniteProduit() {
    for (const bouton of document.querySelectorAll("#produit-unite [data-unite]")) {
        bouton.classList.toggle("actif", bouton.dataset.unite === uniteFicheProduit);
    }
    document.getElementById("bloc-poids-piece").classList.toggle("cache", uniteFicheProduit === "poids");
    document.getElementById("bloc-dechet").classList.toggle("cache", uniteFicheProduit !== "poids");
}

for (const bouton of document.querySelectorAll("#produit-unite [data-unite]")) {
    bouton.addEventListener("click", function () {
        uniteFicheProduit = bouton.dataset.unite;
        majUniteProduit();
        majBoutonProduit();
    });
}
champPoidsPiece.addEventListener("input", majBoutonProduit);
champDechet.addEventListener("input", majBoutonProduit);

// Nouveau produit : si le nom ressemble à un produit existant, on le propose
champsProduit.nom.addEventListener("input", function () {
    if (!produitOuvert || !produitOuvert.nouveau) {
        return;
    }
    const proches = chercherProduits(champsProduit.nom.value, false).slice(0, 3);
    remplirSuggestions(boiteExistants, proches, function (existant) {
        cacherBoite(boiteExistants);
        utiliserProduitExistant(existant);
    });
    if (proches.length) {
        const titre = document.createElement("p");
        titre.className = "suggestion-vide";
        titre.textContent = "Déjà dans tes produits — c'est l'un d'eux ?";
        boiteExistants.prepend(titre);
    }
});
champsProduit.nom.addEventListener("blur", () => cacherPlusTard(champsProduit.nom, boiteExistants));

// On abandonne la création et on utilise le produit existant
function utiliserProduitExistant(existant) {
    const apres = apresCreationProduit;
    if (photoEnAttente) {
        URL.revokeObjectURL(photoEnAttente.url);
        photoEnAttente = null;
    }
    fermerFenetre(fenetreProduit);
    if (apres) {
        apres(existant, true);
    } else {
        ouvrirFicheProduit(existant.id);
    }
}

for (const champ of Object.values(champsProduit)) {
    champ.addEventListener("input", majBoutonProduit);
}

function messageFicheProduit(texte, type) {
    const el = document.getElementById("message-fiche-produit");
    el.textContent = texte;
    el.className = "message-produit " + type;
}

document.getElementById("btn-fermer-produit").addEventListener("click", () => fermerFenetre(fenetreProduit));
actionsFermeture.set(fenetreProduit, function () {
    if (photoEnAttente) {
        URL.revokeObjectURL(photoEnAttente.url);
        photoEnAttente = null;
    }
    cacherBoite(boiteExistants);
});

document.getElementById("produit-photo-zone").addEventListener("click", function () {
    if (produitOuvert.nouveau) {
        // Nouveau produit : la photo est gardée de côté jusqu'à "Confirmer"
        prendrePhoto({ type: "nouveau-produit" }, "camera");
        return;
    }
    const cible = { type: "produit", id: produitOuvert.id };
    if (produitOuvert.photoId) {
        ouvrirGalerie(cible);
    } else {
        prendrePhoto(cible, "camera");
    }
});

document.getElementById("btn-produit-scanner").addEventListener("click", function () {
    ouvrirScanner(async function (code) {
        messageFicheProduit("Recherche du produit " + code + "…", "info-produit");
        const r = await infosCodeBarres(code);
        if (!r.code) {
            messageFicheProduit(r.erreur, "erreur-produit");
            return;
        }
        const autre = produits.find((x) => x.code === r.code && x !== produitOuvert);
        if (autre && produitOuvert.nouveau) {
            afficherToast(`Déjà dans tes produits : ${autre.nom}`);
            utiliserProduitExistant(autre);
            return;
        }
        if (autre) {
            messageFicheProduit(`Ce code-barres est déjà celui de « ${autre.nom} ». Utilise « Fusionner ».`, "erreur-produit");
            return;
        }
        codeFicheProduit = r.code;
        afficherCodeProduit();
        if (!r.erreur) {
            if (champsProduit.nom.value.trim() === "") {
                champsProduit.nom.value = r.nom;
            }
            if (r.kcal100 !== undefined) {
                champsProduit.kcal100.value = r.kcal100;
            }
            if (r.prot100 !== undefined) {
                champsProduit.prot100.value = r.prot100;
            }
            messageFicheProduit("✓ Code-barres ajouté et valeurs remplies.", "ok-produit");
        } else {
            messageFicheProduit("Code-barres ajouté. " + r.erreur, "info-produit");
        }
        majBoutonProduit();
    });
});

btnProduitConfirmer.addEventListener("click", async function () {
    const p = produitOuvert;
    const nom = champsProduit.nom.value.trim();
    const kcal100 = parseFloat(champsProduit.kcal100.value);
    const prot100 = parseFloat(champsProduit.prot100.value) || 0;
    const prixKg = parseFloat(champsProduit.prixKg.value) || 0;

    champsProduit.nom.classList.toggle("erreur", nom === "");
    champsProduit.kcal100.classList.toggle("erreur", isNaN(kcal100) || kcal100 < 0);
    if (nom === "" || isNaN(kcal100) || kcal100 < 0 || prot100 < 0 || prixKg < 0) {
        return;
    }
    const doublon = produits.find((x) => x !== p && simplifier(x.nom) === simplifier(nom));
    if (doublon) {
        messageFicheProduit(`« ${doublon.nom} » existe déjà. Utilise « Fusionner » ou change le nom.`, "erreur-produit");
        return;
    }

    const poidsPiece = parseFloat(champPoidsPiece.value) || 0;
    if (uniteFicheProduit !== "poids" && poidsPiece <= 0) {
        champPoidsPiece.classList.add("erreur");
        messageFicheProduit("Indique le poids d'une pièce (ex : œuf 55 g, canette 330 g).", "erreur-produit");
        return;
    }
    champPoidsPiece.classList.remove("erreur");

    // Les anciens repas ne changent pas : seuls les prochains ajouts utilisent ces valeurs
    const etaitNouveau = Boolean(p.nouveau);
    const ancienneUnite = uniteDe(p);
    p.nom = nom;
    p.kcal100 = kcal100;
    p.prot100 = prot100;
    p.prixKg = prixKg;
    p.code = codeFicheProduit;
    p.unite = uniteFicheProduit;
    p.poidsPiece = uniteFicheProduit === "poids" ? (p.poidsPiece || null) : poidsPiece;
    p.dechet = uniteFicheProduit === "poids" ? Math.min(90, Math.max(0, parseFloat(champDechet.value) || 0)) : 0;
    p.maj = formaterDate(new Date());
    convertirStock(p, ancienneUnite);
    if (p.nouveau) {
        delete p.nouveau;
        produits.push(p);
    }
    if (photoEnAttente) {
        if (p.photoId) {
            await supprimerPhotoBDD(p.photoId);
            oublierUrl(p.photoId);
        }
        p.photoId = await ajouterPhotoBDD(photoEnAttente.blob);
        URL.revokeObjectURL(photoEnAttente.url);
        photoEnAttente = null;
    }
    await sauverProduit(p);
    afficherListeProduits();
    const apres = apresCreationProduit;
    fermerFenetre(fenetreProduit);
    if (etaitNouveau && apres) {
        apres(p, false);
    }
});

document.getElementById("btn-produit-ajouter-repas").addEventListener("click", function () {
    const p = produitOuvert;
    const grammes = estAlaPiece(p) && p.poidsPiece ? p.poidsPiece : 100;
    const ingredient = { ...p, grammes: grammes };
    if (estAlaPiece(p)) {
        ingredient.pieces = 1;
    }
    ouvrirAjoutIngredients(p.nom, [ingredient], "");
});

document.getElementById("btn-produit-supprimer").addEventListener("click", async function () {
    const p = produitOuvert;
    if (!confirm(`Supprimer « ${p.nom} » de tes produits ?\n(Tes anciens repas ne changent pas.)`)) {
        return;
    }
    if (p.photoId) {
        await supprimerPhotoBDD(p.photoId);
        oublierUrl(p.photoId);
    }
    await supprimerProduitBDD(p.id);
    produits.splice(produits.indexOf(p), 1);
    afficherListeProduits();
    fermerFenetre(fenetreProduit);
});

document.getElementById("btn-produit-fusionner").addEventListener("click", function () {
    const select = document.getElementById("select-fusion");
    select.innerHTML = "";
    const autres = produits
        .filter((x) => x !== produitOuvert)
        .sort((a, b) => simplifier(a.nom).localeCompare(simplifier(b.nom), "fr"));
    for (const x of autres) {
        const option = document.createElement("option");
        option.value = x.id;
        option.textContent = x.nom;
        select.appendChild(option);
    }
    document.getElementById("zone-fusion").classList.toggle("cache");
});

document.getElementById("btn-fusion-valider").addEventListener("click", async function () {
    const source = produitOuvert;
    const cible = produitParId(parseInt(document.getElementById("select-fusion").value, 10));
    if (!cible || !confirm(`Fusionner « ${source.nom} » dans « ${cible.nom} » ?`)) {
        return;
    }
    if (!cible.code && source.code) {
        cible.code = source.code;
    }
    if (!cible.photoId && source.photoId) {
        cible.photoId = source.photoId;
        source.photoId = null;
    }
    if (source.stock && source.stock.mode === "grammes") {
        if (!cible.stock) {
            cible.stock = { ...source.stock };
        } else if (cible.stock.mode === "grammes") {
            cible.stock.quantite += source.stock.quantite;
        }
    }
    if (source.photoId) {
        await supprimerPhotoBDD(source.photoId);
    }
    await sauverProduit(cible);
    await supprimerProduitBDD(source.id);
    produits.splice(produits.indexOf(source), 1);
    afficherListeProduits();
    fermerFenetre(fenetreProduit);
});

// =====================================================================
// 6 septies. Mes plats
// =====================================================================
async function chargerPlats() {
    plats.length = 0;
    plats.push(...await lireTousPlatsBDD());
}

// Valeurs à jour d'un ingrédient (si le produit a changé de prix depuis)
function valeursActuelles(ingredient) {
    const p = trouverProduit(ingredient.code, ingredient.nom);
    const v = {
        nom: ingredient.nom,
        grammes: ingredient.grammes,
        kcal100: p ? p.kcal100 : ingredient.kcal100,
        prot100: p ? p.prot100 : ingredient.prot100,
        prixKg: p ? (p.prixKg || 0) : (ingredient.prixKg || 0)
    };
    const code = ingredient.code || (p && p.code);
    if (code) {
        v.code = code;
    }
    if (ingredient.pieces !== undefined) {
        v.pieces = ingredient.pieces;
    } else if (estAlaPiece(p) && p.poidsPiece) {
        v.pieces = Math.round((ingredient.grammes / p.poidsPiece) * 10) / 10;
    }
    return v;
}

function totaux(liste) {
    let kcal = 0;
    let prot = 0;
    let prix = 0;
    for (const a of liste) {
        kcal += (a.grammes * (a.kcal100 || 0)) / 100;
        prot += (a.grammes * (a.prot100 || 0)) / 100;
        prix += (a.grammes * (a.prixKg || 0)) / 1000;
    }
    return `${kcal.toFixed(0)} kcal · ${prot.toFixed(1)} g prot · ${prix.toFixed(2)} €`;
}

const fenetrePlats = document.getElementById("fenetre-plats");

function ouvrirListePlats() {
    afficherListePlats();
    ouvrirFenetre(fenetrePlats);
}

function afficherListePlats() {
    const liste = document.getElementById("liste-plats");
    liste.innerHTML = "";
    if (plats.length === 0) {
        const vide = document.createElement("p");
        vide.className = "aide";
        vide.textContent = "Aucun plat. Crée-en un ici, ou depuis la fiche d'un repas (« Enregistrer comme plat »).";
        liste.appendChild(vide);
        return;
    }
    const tri = document.getElementById("tri-plats").value;
    const infos = plats.map(function (plat) {
        const ings = plat.ingredients.map(valeursActuelles);
        let kcal = 0;
        let prot = 0;
        let prix = 0;
        let grammes = 0;
        for (const a of ings) {
            kcal += (a.grammes * (a.kcal100 || 0)) / 100;
            prot += (a.grammes * (a.prot100 || 0)) / 100;
            prix += (a.grammes * (a.prixKg || 0)) / 1000;
            grammes += a.grammes;
        }
        return {
            plat, kcal, prot, prix, grammes,
            nb: ings.length,
            temps: plat.dernierTemps || null,
            densite: grammes > 0 ? (kcal / grammes) * 100 : 0,
            meilleur: kcal > 0 ? (prot / kcal) * 100 : 0
        };
    });

    // Critère de tri, et ce qu'on affiche en plus sur chaque ligne
    const criteres = {
        nom: { ordre: (a, b) => simplifier(a.plat.nom).localeCompare(simplifier(b.plat.nom), "fr") },
        meilleur: { ordre: (a, b) => b.meilleur - a.meilleur, texte: (x) => `🏆 ${x.meilleur.toFixed(1)} g prot / 100 kcal` },
        kcal: { ordre: (a, b) => a.kcal - b.kcal },
        prot: { ordre: (a, b) => b.prot - a.prot },
        prix: { ordre: (a, b) => a.prix - b.prix },
        temps: {
            ordre: (a, b) => (a.temps ?? Infinity) - (b.temps ?? Infinity),
            texte: (x) => (x.temps ? `⏱ ${dureeLisible(x.temps)}` : "⏱ pas encore chronométré")
        },
        grammes: { ordre: (a, b) => a.grammes - b.grammes, texte: (x) => `⚖️ ${Math.round(x.grammes)} g` },
        densite: { ordre: (a, b) => a.densite - b.densite, texte: (x) => `🪶 ${x.densite.toFixed(0)} kcal / 100 g` },
        nb: { ordre: (a, b) => a.nb - b.nb }
    };
    const critere = criteres[tri] || criteres.nom;
    infos.sort(critere.ordre);

    infos.forEach(function (x, rang) {
        const plat = x.plat;
        const ligne = document.createElement("button");
        ligne.type = "button";
        ligne.className = "ligne-produit";
        const vignette = document.createElement("span");
        vignette.className = "vignette";
        vignette.textContent = tri !== "nom" && rang < 3 ? ["🥇", "🥈", "🥉"][rang] : "🍲";
        const texte = document.createElement("span");
        texte.className = "texte-produit";
        const nom = document.createElement("strong");
        nom.textContent = plat.nom + (plat.recette ? " 📖" : "") + (plat.photoIds && plat.photoIds.length ? " 🖼️" : "");
        const details = document.createElement("small");
        details.textContent = `${x.nb} ingrédient(s) · ${x.kcal.toFixed(0)} kcal · ${x.prot.toFixed(1)} g prot · ${x.prix.toFixed(2)} €`;
        texte.append(nom, details);
        if (critere.texte) {
            const plus = document.createElement("small");
            plus.className = "critere-tri";
            plus.textContent = critere.texte(x);
            texte.appendChild(plus);
        }
        ligne.append(vignette, texte);
        ligne.addEventListener("click", () => ouvrirEditeurPlat(plat.id));
        liste.appendChild(ligne);
    });
}

document.getElementById("tri-plats").addEventListener("change", afficherListePlats);

document.getElementById("btn-fermer-plats").addEventListener("click", () => fermerFenetre(fenetrePlats));
document.getElementById("btn-nouveau-plat").addEventListener("click", () => ouvrirEditeurPlat(null));

// ---- Éditeur de plat
const fenetrePlat = document.getElementById("fenetre-plat");
const champNomPlat = document.getElementById("plat-nom");
const champRecettePlat = document.getElementById("plat-recette");
const champRecherchePlat = document.getElementById("plat-recherche");
const boiteSuggestionsPlat = document.getElementById("plat-suggestions");
let platEdite = null;

function ouvrirEditeurPlat(id, modele) {
    const source = id !== null ? plats.find((x) => x.id === id) : modele;
    platEdite = {
        id: id,
        nom: source ? source.nom : "",
        recette: source ? (source.recette || "") : "",
        ingredients: source ? source.ingredients.map((i) => ({ ...i })) : [],
        photoIds: source && source.photoIds ? source.photoIds.slice() : [],
        dernierTemps: source ? source.dernierTemps || null : null,
        photosAjoutees: [],   // prises pendant cette modification
        photosRetirees: [],   // à supprimer seulement si on enregistre
        enregistre: false
    };
    majBoutonPhotosPlat();
    champNomPlat.value = platEdite.nom;
    champNomPlat.classList.remove("erreur");
    champRecettePlat.value = platEdite.recette;
    champRecherchePlat.value = "";
    document.getElementById("btn-plat-supprimer").classList.toggle("cache", id === null);
    afficherIngredientsPlat();
    ouvrirFenetre(fenetrePlat);
}

function ligneIngredient(conteneur, ingredient, quandChange, quandSupprime) {
    const ligne = document.createElement("div");
    ligne.className = "ligne-ingredient";
    const nom = document.createElement("span");
    nom.className = "nom-ingredient";
    nom.textContent = ingredient.nom;
    const champ = document.createElement("input");
    champ.type = "number";
    champ.inputMode = "decimal";
    champ.step = "any";
    champ.min = "0";
    champ.placeholder = "--";
    champ.value = ingredient.grammes;
    const unite = document.createElement("span");
    unite.className = "unite";
    unite.textContent = "g";
    champ.addEventListener("input", function () {
        ingredient.grammes = parseFloat(champ.value) || 0;
        quandChange();
    });
    // Produit compté à la pièce : on peut aussi changer le nombre de pièces
    const produitIng = trouverProduit(ingredient.code, ingredient.nom);
    if (estAlaPiece(produitIng) && produitIng.poidsPiece) {
        if (ingredient.pieces === undefined) {
            ingredient.pieces = Math.round((ingredient.grammes / produitIng.poidsPiece) * 10) / 10;
        }
        const champPc = document.createElement("input");
        champPc.type = "number";
        champPc.inputMode = "decimal";
        champPc.step = "any";
        champPc.min = "0";
        champPc.className = "champ-pc";
        champPc.value = ingredient.pieces;
        const unitePc = document.createElement("span");
        unitePc.className = "unite";
        unitePc.textContent = "pc";
        champPc.addEventListener("input", function () {
            ingredient.pieces = parseFloat(champPc.value) || 0;
            ingredient.grammes = Math.round(ingredient.pieces * produitIng.poidsPiece * 10) / 10;
            champ.value = ingredient.grammes;
            quandChange();
        });
        ligne.append(nom, champPc, unitePc, champ, unite);
    } else {
        ligne.append(nom, champ, unite);
    }
    if (quandSupprime) {
        const suppr = document.createElement("button");
        suppr.type = "button";
        suppr.className = "suppr-ingredient";
        suppr.textContent = "✕";
        suppr.setAttribute("aria-label", "Retirer " + ingredient.nom);
        suppr.addEventListener("click", quandSupprime);
        ligne.appendChild(suppr);
    }
    conteneur.appendChild(ligne);
    return champ;
}

function afficherIngredientsPlat() {
    const conteneur = document.getElementById("plat-ingredients");
    conteneur.innerHTML = "";
    const majTotal = () => {
        document.getElementById("plat-total").textContent = platEdite.ingredients.length
            ? "Ta portion : " + totaux(platEdite.ingredients.map(valeursActuelles))
            : "Ajoute des ingrédients depuis tes produits.";
    };
    platEdite.ingredients.forEach((ing, k) => {
        ligneIngredient(conteneur, ing, majTotal, function () {
            platEdite.ingredients.splice(k, 1);
            afficherIngredientsPlat();
        });
    });
    majTotal();
}

champRecherchePlat.addEventListener("input", function () {
    const trouves = chercherProduits(champRecherchePlat.value, false);
    remplirSuggestions(boiteSuggestionsPlat, trouves, function (p) {
        const ingredient = { nom: p.nom, grammes: 100, kcal100: p.kcal100, prot100: p.prot100, prixKg: p.prixKg || 0 };
        if (p.code) {
            ingredient.code = p.code;
        }
        platEdite.ingredients.push(ingredient);
        champRecherchePlat.value = "";
        cacherBoite(boiteSuggestionsPlat);
        afficherIngredientsPlat();
        const champs = document.querySelectorAll("#plat-ingredients input");
        champs[champs.length - 1].select();
    });
    if (trouves.length === 0 && champRecherchePlat.value.trim() !== "") {
        boiteSuggestionsPlat.innerHTML = '<p class="suggestion-vide">Introuvable : crée-le d\'abord dans 🥫 Mes produits.</p>';
        boiteSuggestionsPlat.classList.remove("cache");
    }
});
champRecherchePlat.addEventListener("blur", () => cacherPlusTard(champRecherchePlat, boiteSuggestionsPlat));

// Cache les suggestions un peu après avoir quitté la case (sauf si on y est revenu)
function cacherPlusTard(champ, boite) {
    setTimeout(function () {
        if (document.activeElement !== champ) {
            cacherBoite(boite);
        }
    }, 150);
}

function cacherBoite(boite) {
    boite.classList.add("cache");
    boite.innerHTML = "";
}

function majBoutonPhotosPlat() {
    const n = platEdite ? platEdite.photoIds.length : 0;
    document.getElementById("btn-plat-photos").textContent = n === 0 ? "📷 Ajouter une photo" : `🖼️ Voir les photos (${n})`;
}

document.getElementById("btn-plat-photos").addEventListener("click", function () {
    const cible = { type: "plat" };
    if (platEdite.photoIds.length > 0) {
        ouvrirGalerie(cible);
    } else {
        prendrePhoto(cible, "camera");
    }
});

// Fermer l'éditeur sans enregistrer : on jette les photos prises entre-temps
actionsFermeture.set(fenetrePlat, function () {
    if (platEdite && !platEdite.enregistre) {
        for (const id of platEdite.photosAjoutees) {
            supprimerPhotoBDD(id);
            oublierUrl(id);
        }
    }
});

async function enregistrerPlatEdite() {
    platEdite.nom = champNomPlat.value.trim();
    platEdite.recette = champRecettePlat.value.trim();
    if (platEdite.nom === "") {
        champNomPlat.classList.add("erreur");
        champNomPlat.focus();
        return false;
    }
    if (platEdite.ingredients.length === 0) {
        alert("Ajoute au moins un ingrédient.");
        return false;
    }
    const doublon = plats.find((x) => x.id !== platEdite.id && simplifier(x.nom) === simplifier(platEdite.nom));
    if (doublon && !confirm(`Un plat « ${doublon.nom} » existe déjà. Le remplacer ?`)) {
        return false;
    }
    const plat = {
        nom: platEdite.nom,
        recette: platEdite.recette,
        ingredients: platEdite.ingredients.filter((i) => i.grammes > 0),
        photoIds: platEdite.photoIds.slice(),
        dernierTemps: platEdite.dernierTemps
    };
    if (doublon) {
        plat.id = doublon.id;
    } else if (platEdite.id !== null) {
        plat.id = platEdite.id;
    }
    plat.id = await ecrirePlatBDD(plat);
    platEdite.id = plat.id;
    // Les photos retirées sont supprimées maintenant ; les nouvelles sont gardées
    for (const idPhoto of platEdite.photosRetirees) {
        await supprimerPhotoBDD(idPhoto);
        oublierUrl(idPhoto);
    }
    platEdite.photosRetirees = [];
    platEdite.photosAjoutees = [];
    platEdite.enregistre = true;
    await chargerPlats();
    afficherListePlats();
    return true;
}

document.getElementById("btn-plat-enregistrer").addEventListener("click", async function () {
    if (await enregistrerPlatEdite()) {
        fermerFenetre(fenetrePlat);
    }
});

document.getElementById("btn-plat-utiliser").addEventListener("click", function () {
    if (platEdite.ingredients.length === 0) {
        alert("Ajoute au moins un ingrédient.");
        return;
    }
    ouvrirAjoutIngredients(champNomPlat.value.trim() || "Plat", platEdite.ingredients, champRecettePlat.value.trim(), platEdite.id);
});

document.getElementById("btn-plat-supprimer").addEventListener("click", async function () {
    if (platEdite.id === null || !confirm(`Supprimer le plat « ${platEdite.nom} » ?`)) {
        return;
    }
    const platEnBase = plats.find((x) => x.id === platEdite.id);
    const photos = new Set([...(platEnBase && platEnBase.photoIds ? platEnBase.photoIds : []), ...platEdite.photoIds]);
    for (const idPhoto of photos) {
        await supprimerPhotoBDD(idPhoto);
        oublierUrl(idPhoto);
    }
    platEdite.photosAjoutees = [];
    await supprimerPlatBDD(platEdite.id);
    await chargerPlats();
    afficherListePlats();
    fermerFenetre(fenetrePlat);
});

document.getElementById("btn-fermer-plat").addEventListener("click", () => fermerFenetre(fenetrePlat));

// Depuis la fiche d'un repas : "Enregistrer comme plat"
async function enregistrerCommePlat(m) {
    const r = repas[m];
    if (r.articles.length === 0) {
        alert("Ce repas est vide : ajoute d'abord des articles.");
        return;
    }
    const nomPropose = (r.note || "").split("\n")[0].trim();
    const nom = prompt("Nom du plat :", nomPropose);
    if (nom === null || nom.trim() === "") {
        return;
    }
    const existant = plats.find((x) => simplifier(x.nom) === simplifier(nom));
    if (existant && !confirm(`Un plat « ${existant.nom} » existe déjà. Le remplacer ?`)) {
        return;
    }
    // Les photos du repas deviennent celles du plat (copiées : supprimer le repas ne les efface pas)
    const photoIds = [];
    for (const idPhoto of photosDe(r)) {
        const photo = await lirePhotoBDD(idPhoto);
        if (photo) {
            photoIds.push(await ajouterPhotoBDD(photo.blob));
        }
    }
    const plat = {
        nom: nom.trim(),
        recette: r.recette || "",
        ingredients: r.articles.map(function (a) {
            const ing = { ...a };
            delete ing.deduit;
            delete ing.deduitDe;
            delete ing.deduitMode;
            return ing;
        }),
        photoIds: photoIds,
        dernierTemps: tempsChrono(r) > 0 ? tempsChrono(r) : null
    };
    if (existant) {
        plat.id = existant.id;
        for (const idPhoto of existant.photoIds || []) {
            await supprimerPhotoBDD(idPhoto);
        }
    }
    const idPlat = await ecrirePlatBDD(plat);
    r.platId = idPlat;
    await sauvegarder();
    await chargerPlats();
    alert(`✓ Plat « ${plat.nom} » enregistré (${plat.ingredients.length} ingrédients`
        + (photoIds.length ? `, ${photoIds.length} photo(s)` : "") + ").");
}

// =====================================================================
// 6 octies. Ajouter un plat (ou un produit) à un repas, en ajustant les grammes
// =====================================================================
const fenetrePlatRepas = document.getElementById("fenetre-plat-repas");
let ajoutEnCours = null;

function ouvrirAjoutIngredients(titre, ingredients, recette, platId = null, repasDestination = null) {
    ajoutEnCours = { titre: titre, recette: recette || "", platId: platId, ingredients: ingredients.map(valeursActuelles) };
    document.getElementById("pr-titre").textContent = "🍽 " + titre;

    const select = document.getElementById("pr-destination");
    select.innerHTML = "";
    const nouveau = document.createElement("option");
    nouveau.value = "nouveau";
    nouveau.textContent = "➕ Un nouveau repas";
    select.appendChild(nouveau);
    for (let m = 0; m < repas.length; m++) {
        const option = document.createElement("option");
        option.value = m;
        option.textContent = repas[m].nom + (repas[m].articles.length ? ` (${repas[m].articles.length} articles)` : " (vide)");
        select.appendChild(option);
    }
    const dernier = repas.length - 1;
    select.value = repasDestination !== null
        ? String(repasDestination)
        : repas[dernier] && repas[dernier].articles.length === 0 ? String(dernier) : "nouveau";

    const conteneur = document.getElementById("pr-ingredients");
    conteneur.innerHTML = "";
    const majTotal = () => {
        document.getElementById("pr-total").textContent = "Total : " + totaux(ajoutEnCours.ingredients);
    };
    for (const ing of ajoutEnCours.ingredients) {
        ligneIngredient(conteneur, ing, majTotal, null);
    }
    majTotal();
    ouvrirFenetre(fenetrePlatRepas);
}

document.getElementById("btn-pr-annuler").addEventListener("click", () => fermerFenetre(fenetrePlatRepas));

document.getElementById("btn-pr-valider").addEventListener("click", async function () {
    const aAjouter = ajoutEnCours.ingredients.filter((i) => i.grammes > 0);
    if (aAjouter.length === 0) {
        alert("Tous les grammes sont à 0.");
        return;
    }
    const destination = document.getElementById("pr-destination").value;
    let m;
    if (destination === "nouveau") {
        repas.push(nouveauRepas("repas " + (repas.length + 1)));
        m = repas.length - 1;
        repas[m].note = ajoutEnCours.titre;
    } else {
        m = parseInt(destination, 10);
        if (!repas[m].note) {
            repas[m].note = ajoutEnCours.titre;
        }
    }
    for (const a of aAjouter) {
        const article = { ...a };
        repas[m].articles.push(article);
        await deduireDuStock(article);
    }
    if (ajoutEnCours.recette) {
        // Le repas a déjà une recette : celle du plat est ajoutée en dessous
        repas[m].recette = repas[m].recette
            ? repas[m].recette + "\n\n— " + ajoutEnCours.titre + " —\n" + ajoutEnCours.recette
            : ajoutEnCours.recette;
    }
    if (ajoutEnCours.platId !== null) {
        repas[m].platId = ajoutEnCours.platId; // pour retenir le temps de cuisine de ce plat
    }
    await sauvegarder();
    mettreAJourSelectRepas();
    selectRepas.value = m;
    repasOuverts.add(m);
    afficher();
    fermerToutesLesFenetres();
    if (repas[m].recette) {
        ouvrirRecette(m);
    }
});

// =====================================================================
// 6 nonies. Panneau "Recette" (reste en haut de l'écran pendant qu'on cuisine)
// =====================================================================
const panneauRecette = document.getElementById("panneau-recette");
const recetteTexte = document.getElementById("recette-texte");
const recetteEdition = document.getElementById("recette-edition");
const recetteChamp = document.getElementById("recette-champ");
const recetteCorps = document.getElementById("recette-corps");

function ouvrirRecette(m, edition = false) {
    repasRecette = m;
    const r = repas[m];
    const titre = (r.note || "").split("\n")[0].trim();
    document.getElementById("recette-titre").textContent = "📖 " + (titre || r.nom);
    recetteCorps.classList.remove("cache");
    const texte = r.recette || "";
    if (texte === "" || edition) {
        recetteChamp.value = texte;
        recetteEdition.classList.remove("cache");
        recetteTexte.classList.add("cache");
    } else {
        recetteTexte.textContent = texte;
        recetteTexte.classList.remove("cache");
        recetteEdition.classList.add("cache");
    }
    panneauRecette.classList.remove("cache");
    ajusterEspaceRecette();
}

function fermerRecette() {
    repasRecette = null;
    panneauRecette.classList.add("cache");
    ajusterEspaceRecette();
}

// Laisse de la place en haut de la page pour que le panneau ne cache rien
function ajusterEspaceRecette() {
    document.body.style.paddingTop = panneauRecette.classList.contains("cache")
        ? ""
        : (panneauRecette.offsetHeight + 16) + "px";
}

document.getElementById("btn-recette-fermer").addEventListener("click", fermerRecette);
document.getElementById("btn-recette-reduire").addEventListener("click", function () {
    recetteCorps.classList.toggle("cache");
    ajusterEspaceRecette();
});
document.getElementById("btn-recette-modifier").addEventListener("click", function () {
    if (repasRecette !== null) {
        ouvrirRecette(repasRecette, recetteEdition.classList.contains("cache"));
    }
});
document.getElementById("btn-recette-enregistrer").addEventListener("click", async function () {
    if (repasRecette === null) {
        return;
    }
    repas[repasRecette].recette = recetteChamp.value.trim();
    await sauvegarder();
    afficher();
    if (repas[repasRecette].recette) {
        ouvrirRecette(repasRecette);
    } else {
        fermerRecette();
    }
});
window.addEventListener("resize", ajusterEspaceRecette);

// Boutons de la fiche repas
document.getElementById("btn-fr-recette").addEventListener("click", function () {
    const m = repasFiche;
    fermerFenetre(fenetreRepas);
    ouvrirRecette(m, !repas[m].recette);
});
document.getElementById("btn-fr-plat").addEventListener("click", () => enregistrerCommePlat(repasFiche));

// =====================================================================
// 6 decies. Menu ☰
// =====================================================================
const fenetreMenu = document.getElementById("fenetre-menu");

// Le bouton ☰ existe aussi en haut de chaque page (courses, stock, plats, produits)
for (const bouton of document.querySelectorAll(".btn-menu-page")) {
    bouton.addEventListener("click", function () {
        majBadges();
        ouvrirFenetre(fenetreMenu);
    });
}

document.getElementById("btn-menu").addEventListener("click", function () {
    majBadges();
    ouvrirFenetre(fenetreMenu);
});

for (const bouton of fenetreMenu.querySelectorAll("[data-action]")) {
    bouton.addEventListener("click", function () {
        const action = bouton.dataset.action;
        fermerToutesLesFenetres(); // on quitte la page en cours (et le menu)
        if (action === "courses") {
            ouvrirCourses();
        } else if (action === "stock") {
            ouvrirStock();
        } else if (action === "aujourdhui") {
            dateCourante = new Date();
            chargerJour();
        } else if (action === "plats") {
            ouvrirListePlats();
        } else if (action === "produits") {
            ouvrirListeProduits();
        } else if (action === "claude") {
            ouvrirImportRepas();
        } else if (action === "donnees") {
            ouvrirDonnees();
        }
    });
}

// =====================================================================
// 6 undecies. Petit message en bas de l'écran (toast)
// =====================================================================
const toast = document.getElementById("toast");
let minuteurToast = null;

function afficherToast(texte) {
    toast.textContent = texte;
    toast.classList.remove("cache", "visible");
    void toast.offsetWidth;
    toast.classList.add("visible");
    clearTimeout(minuteurToast);
    minuteurToast = setTimeout(() => toast.classList.remove("visible"), 2600);
}

// =====================================================================
// 6 duodecies. STOCK
// Le stock est rangé dans chaque produit : produit.stock =
//   { mode: "grammes", quantite, derniereQuantite, seuil }  ou
//   { mode: "etat", etat: "plein" | "presque" | "fini" }
// =====================================================================
let panier = [];             // courses en cours (gardées même si l'appli se ferme)
let historiqueCourses = [];  // courses validées
let reglages = {};           // { stockDepuis: "2026-12-14" }

async function chargerDivers() {
    const p = await lireDiversBDD("panier");
    const h = await lireDiversBDD("historique-courses");
    const r = await lireDiversBDD("reglages");
    panier = p ? p.valeur : [];
    historiqueCourses = h ? h.valeur : [];
    reglages = r ? r.valeur : {};
    majBadges();
}

// Stock compté (en grammes ou en pièces), par opposition à "plein / presque fini / fini"
function stockCompte(st) {
    return Boolean(st) && (st.mode === "grammes" || st.mode === "pieces");
}

// Seuil "presque fini" automatique (modifiable dans la fiche de stock) :
// pièces : 2 ou moins ; grammes : 20 % du dernier ACHAT (au moins 50 g)
function seuilAuto(st) {
    if (st.mode === "pieces") {
        return 2;
    }
    const achat = st.dernierAchat || st.derniereQuantite || 0;
    return Math.max(50, Math.round(achat * 0.2));
}

function seuilDe(p) {
    const st = p.stock;
    if (st.seuil !== null && st.seuil !== undefined && st.seuil !== "") {
        return st.seuil;
    }
    return seuilAuto(st);
}

// Un produit change de façon d'être compté : on convertit son stock (g <-> pièces)
function convertirStock(p, ancienneUnite) {
    const st = p.stock;
    if (!stockCompte(st) || !p.poidsPiece) {
        if (st && st.mode === "grammes" && estAlaPiece(p) && !p.poidsPiece) {
            st.mode = "pieces";
        }
        return;
    }
    if (estAlaPiece(p) && st.mode === "grammes") {
        st.mode = "pieces";
        st.quantite = Math.round(st.quantite / p.poidsPiece);
        st.derniereQuantite = Math.round((st.derniereQuantite || 0) / p.poidsPiece);
        st.seuil = null;
    } else if (!estAlaPiece(p) && st.mode === "pieces") {
        st.mode = "grammes";
        st.quantite = Math.round(st.quantite * p.poidsPiece);
        st.derniereQuantite = Math.round((st.derniereQuantite || 0) * p.poidsPiece);
        st.seuil = null;
    }
}

// "ok", "presque" ou "fini"
function niveauStock(p) {
    const st = p.stock;
    if (!st) {
        return null;
    }
    if (st.mode === "etat") {
        return st.etat === "plein" ? "ok" : st.etat;
    }
    if (st.quantite <= 0) {
        return "fini";
    }
    return st.quantite <= seuilDe(p) ? "presque" : "ok";
}

const produitsSuivis = () => produits.filter((p) => p.stock);
const produitsARacheter = () => produitsSuivis().filter((p) => niveauStock(p) !== "ok");
// "Vu" : tu as remarqué que le produit est presque fini / fini.
// stock.vu garde le niveau au moment du "Vu" : s'il change (presque -> fini), le produit remonte.
//  - presque fini + vu -> reprend sa place normale dans "En stock"
//  - fini + vu         -> rangé tout en bas ("Vus, à racheter")
// Dans les deux cas il reste dans la liste de courses.
function vuAuNiveauActuel(p) {
    if (!p.stock || !p.stock.vu) {
        return false;
    }
    const niveau = niveauStock(p);
    return niveau !== "ok" && (p.stock.vu === true || p.stock.vu === niveau);
}
const estVu = (p) => vuAuNiveauActuel(p) && niveauStock(p) === "fini";
const estPresqueVu = (p) => vuAuNiveauActuel(p) && niveauStock(p) === "presque";

function texteQuantite(p) {
    const st = p.stock;
    if (st.mode === "etat") {
        return { plein: "Plein", presque: "Presque fini", fini: "Fini" }[st.etat];
    }
    if (st.mode === "pieces") {
        const n = Math.round(st.quantite * 10) / 10;
        return n + (n >= 2 ? " pièces" : " pièce");
    }
    return st.quantite >= 1000 ? (st.quantite / 1000).toFixed(2).replace(/\.?0+$/, "") + " kg" : Math.round(st.quantite) + " g";
}

// Un article est mangé : on enlève ses grammes du stock (seulement à partir du jour où le stock existe)
async function deduireDuStock(article, forcer = false) {
    if (!reglages.stockDepuis || (!forcer && formaterDate(dateCourante) < reglages.stockDepuis)) {
        return;
    }
    const p = trouverProduit(article.code, article.nom);
    if (!p || !stockCompte(p.stock)) {
        return; // pas suivi (repas dehors, huile…)
    }
    // En pièces : le nombre de pièces mangées (ou déduit des grammes)
    const mange = p.stock.mode === "pieces"
        ? (article.pieces !== undefined ? article.pieces
            : Math.max(1, Math.round(article.grammes / (p.poidsPiece || article.grammes))))
        : article.grammes;
    const enleve = Math.min(mange, Math.max(0, p.stock.quantite));
    p.stock.quantite = Math.max(0, p.stock.quantite - mange);
    if (mange > enleve) {
        p.stock.aVerifier = true; // on a mangé plus que ce que le stock indiquait
    }
    article.deduit = enleve;
    article.deduitMode = p.stock.mode;
    article.deduitDe = p.id;
    await sauverProduit(p);
    majBadges();
}

// Article supprimé ou modifié : on remet dans le stock ce qui avait été enlevé
async function rendreAuStock(article) {
    if (!article.deduit) {
        return;
    }
    const p = produitParId(article.deduitDe) || trouverProduit(article.code, article.nom);
    if (p && stockCompte(p.stock) && p.stock.mode === (article.deduitMode || "grammes")) {
        p.stock.quantite += article.deduit;
        await sauverProduit(p);
    }
    delete article.deduit;
    delete article.deduitDe;
    delete article.deduitMode;
    majBadges();
}

async function activerStock() {
    if (!reglages.stockDepuis) {
        reglages.stockDepuis = formaterDate(new Date());
        await ecrireDiversBDD("reglages", reglages);
    }
}

function majBadges() {
    const nbPanier = panier.length;
    const badgePanier = document.getElementById("badge-panier");
    badgePanier.textContent = nbPanier;
    badgePanier.classList.toggle("cache", nbPanier === 0);
    const nbBas = produitsARacheter().filter((p) => !vuAuNiveauActuel(p)).length;
    const badgeStock = document.getElementById("badge-stock");
    badgeStock.textContent = nbBas;
    badgeStock.classList.toggle("cache", nbBas === 0);
}

// ---- Page Stock
const fenetreStock = document.getElementById("fenetre-stock");
const rechercheStock = document.getElementById("stock-recherche");
const boiteSuggestionsStock = document.getElementById("stock-suggestions");

function ouvrirStock() {
    rechercheStock.value = "";
    afficherStock();
    ouvrirFenetre(fenetreStock);
}

function ligneStock(conteneur, p) {
    const niveau = niveauStock(p);
    const ligne = document.createElement("button");
    ligne.type = "button";
    ligne.className = "ligne-produit ligne-stock niveau-" + niveau;

    const vignette = document.createElement("span");
    vignette.className = "vignette";
    if (p.photoId) {
        const img = document.createElement("img");
        img.alt = "";
        chargerImage(img, p.photoId);
        vignette.appendChild(img);
    } else {
        vignette.textContent = p.stock.mode === "etat" ? "🫙" : p.stock.mode === "pieces" ? "🔢" : "📦";
    }

    const texte = document.createElement("span");
    texte.className = "texte-produit";
    const nom = document.createElement("strong");
    nom.textContent = p.nom + (p.stock.aVerifier ? " ⚠️" : "");
    texte.appendChild(nom);
    // Une pastille de couleur : vert = ok, orange = presque fini, rouge = fini
    const etat = document.createElement("small");
    etat.className = "etat-stock";
    etat.textContent = niveau === "fini" ? "🔴 Fini" : niveau === "presque" ? "🟠 Presque fini" : "🟢 OK";
    texte.appendChild(etat);

    const quantite = document.createElement("span");
    quantite.className = "quantite-stock";
    quantite.textContent = texteQuantite(p);

    ligne.append(vignette, texte, quantite);
    ligne.addEventListener("click", () => ouvrirFicheStock(p.id));
    conteneur.appendChild(ligne);
}

function afficherStock() {
    const liste = document.getElementById("liste-stock");
    liste.innerHTML = "";
    const recherche = simplifier(rechercheStock.value);
    const suivis = produitsSuivis()
        .filter((p) => recherche === "" || simplifier(p.nom).includes(recherche))
        .sort((a, b) => simplifier(a.nom).localeCompare(simplifier(b.nom), "fr"));

    if (suivis.length === 0) {
        const vide = document.createElement("p");
        vide.className = "aide vide-centre";
        vide.textContent = produitsSuivis().length === 0
            ? "Ton stock est vide. Valide des courses 🛒, ou tape le nom d'un produit ci-dessus pour noter ce que tu as déjà chez toi."
            : "Aucun produit trouvé.";
        liste.appendChild(vide);
        return;
    }

    const aRacheter = suivis.filter((p) => niveauStock(p) !== "ok" && !vuAuNiveauActuel(p));
    const enStock = suivis.filter((p) => niveauStock(p) === "ok" || estPresqueVu(p));
    const vus = suivis.filter(estVu);
    if (aRacheter.length > 0) {
        const titre = document.createElement("p");
        titre.className = "lettre-liste alerte";
        titre.textContent = `⚠️ À racheter (${aRacheter.length})`;
        liste.appendChild(titre);
        aRacheter.forEach((p) => ligneStock(liste, p));
    }
    if (enStock.length > 0) {
        const titre = document.createElement("p");
        titre.className = "lettre-liste";
        titre.textContent = `✓ En stock (${enStock.length})`;
        liste.appendChild(titre);
        enStock.forEach((p) => ligneStock(liste, p));
    }
    if (vus.length > 0) {
        const titre = document.createElement("p");
        titre.className = "lettre-liste vu";
        titre.textContent = `👁 Vus, à racheter (${vus.length})`;
        liste.appendChild(titre);
        vus.forEach((p) => ligneStock(liste, p));
    }
}

rechercheStock.addEventListener("input", function () {
    afficherStock();
    // Suggestions : produits PAS encore suivis, pour les ajouter au stock
    const nonSuivis = chercherProduits(rechercheStock.value, false).filter((p) => !p.stock);
    remplirSuggestions(boiteSuggestionsStock, nonSuivis, function (p) {
        rechercheStock.value = "";
        cacherBoite(boiteSuggestionsStock);
        mettreAuStock(p);
    });
});

// Commence à suivre un produit dans le stock (quantité à indiquer)
function mettreAuStock(p) {
    if (p.stock) {
        ouvrirFicheStock(p.id);
        return;
    }
    p.stock = { mode: estAlaPiece(p) ? "pieces" : "grammes", quantite: 0, derniereQuantite: 0, seuil: null };
    ouvrirFicheStock(p.id, true);
}

document.getElementById("btn-stock-nouveau").addEventListener("click", function () {
    ouvrirFicheProduit(null, (p) => mettreAuStock(p));
});
rechercheStock.addEventListener("blur", () => cacherPlusTard(rechercheStock, boiteSuggestionsStock));
document.getElementById("btn-fermer-stock").addEventListener("click", () => fermerFenetre(fenetreStock));

// ---- Fiche stock d'un produit
const fenetreFicheStock = document.getElementById("fenetre-fiche-stock");
const champQuantite = document.getElementById("fs-quantite");
const champSeuil = document.getElementById("fs-seuil");
const btnFsConfirmer = document.getElementById("btn-fs-confirmer");
let ficheStock = null; // { produit, brouillon, nouveau }

function ouvrirFicheStock(id, nouveau = false) {
    const p = produitParId(id);
    ficheStock = { produit: p, brouillon: { ...p.stock }, nouveau: nouveau };
    document.getElementById("fs-nom").textContent = p.nom;
    champQuantite.value = stockCompte(p.stock) ? Math.round(p.stock.quantite * 10) / 10 : "";
    champSeuil.value = p.stock.seuil !== null && p.stock.seuil !== undefined ? p.stock.seuil : "";
    majFicheStock();
    ouvrirFenetre(fenetreFicheStock);
    if (nouveau) {
        champQuantite.focus();
    }
}

function majFicheStock() {
    const b = ficheStock.brouillon;
    const p = ficheStock.produit;
    // Bouton "Vu" : seulement pour un produit fini ou presque fini (enregistré comme tel)
    const btnVu = document.getElementById("btn-fs-vu");
    btnVu.classList.toggle("cache", ficheStock.nouveau || niveauStock(p) === "ok");
    btnVu.textContent = vuAuNiveauActuel(p) ? "↩ Remettre en haut"
        : niveauStock(p) === "fini" ? "👁 Vu (le ranger en bas)" : "👁 Vu (le remettre à sa place)";
    document.getElementById("fs-mode-grammes").classList.toggle("actif", b.mode === "grammes");
    document.getElementById("fs-mode-pieces").classList.toggle("actif", b.mode === "pieces");
    document.getElementById("fs-mode-etat").classList.toggle("actif", b.mode === "etat");
    document.getElementById("fs-zone-grammes").classList.toggle("cache", !stockCompte(b));
    // Boutons rapides et unité selon le mode
    const enPieces = b.mode === "pieces";
    const unite = enPieces ? "pc" : "g";
    document.getElementById("fs-unite").textContent = unite;
    document.getElementById("fs-label-seuil").textContent = `⚠️ « Presque fini » en dessous de (${unite})`;
    const deltas = enPieces ? [-5, -1, 1, 5] : [-100, -10, 10, 100];
    document.querySelectorAll(".boutons-quantite [data-delta]").forEach(function (bouton, k) {
        bouton.dataset.delta = deltas[k];
        bouton.textContent = (deltas[k] > 0 ? "+" : "−") + Math.abs(deltas[k]);
    });
    document.getElementById("fs-zone-etat").classList.toggle("cache", b.mode !== "etat");
    for (const bouton of document.querySelectorAll("#fs-zone-etat [data-etat]")) {
        bouton.classList.toggle("actif", b.etat === bouton.dataset.etat);
    }
    if (stockCompte(b)) {
        const seuil = champSeuil.value !== "" ? parseFloat(champSeuil.value) : seuilAuto(b);
        const q = b.quantite || 0;
        const pastille = document.getElementById("fs-etat");
        pastille.textContent = q <= 0 ? "🔴 Fini" : q <= seuil ? "🟠 Presque fini" : "🟢 OK";
        pastille.className = "pastille-etat " + (q <= 0 ? "fini" : q <= seuil ? "presque" : "ok");
        champSeuil.placeholder = `auto : ${seuilAuto(b)} ${unite}`;
        document.getElementById("fs-info").textContent = (b.dernierAchat ? `Dernier achat : ${b.dernierAchat} ${unite}. ` : "")
            + (p.stock.aVerifier ? "⚠️ Tu as mangé plus que ce qui restait : vérifie la quantité." : "");
    }
    const avant = p.stock;
    const change = ficheStock.nouveau
        || b.mode !== avant.mode
        || (stockCompte(b) && (Math.round(b.quantite * 10) !== Math.round(avant.quantite * 10)
            || String(b.seuil ?? "") !== String(avant.seuil ?? "")))
        || (b.mode === "etat" && b.etat !== avant.etat);
    btnFsConfirmer.disabled = !change;
}

document.getElementById("fs-mode-grammes").addEventListener("click", function () {
    const b = ficheStock.brouillon;
    b.mode = "grammes";
    if (typeof b.quantite !== "number") {
        b.quantite = 0;
        champQuantite.value = 0;
    }
    majFicheStock();
});
document.getElementById("fs-mode-pieces").addEventListener("click", function () {
    const b = ficheStock.brouillon;
    const p = ficheStock.produit;
    if (b.mode === "grammes" && p.poidsPiece) {
        b.quantite = Math.round((b.quantite || 0) / p.poidsPiece);
        b.derniereQuantite = Math.round((b.derniereQuantite || 0) / p.poidsPiece);
    } else if (typeof b.quantite !== "number") {
        b.quantite = 0;
    }
    b.mode = "pieces";
    b.seuil = null;
    champSeuil.value = "";
    champQuantite.value = b.quantite;
    majFicheStock();
});
document.getElementById("fs-mode-etat").addEventListener("click", function () {
    const b = ficheStock.brouillon;
    b.mode = "etat";
    if (!b.etat) {
        b.etat = "plein";
    }
    majFicheStock();
});
for (const bouton of document.querySelectorAll("#fs-zone-etat [data-etat]")) {
    bouton.addEventListener("click", function () {
        ficheStock.brouillon.etat = bouton.dataset.etat;
        majFicheStock();
    });
}
for (const bouton of document.querySelectorAll(".boutons-quantite [data-delta]")) {
    bouton.addEventListener("click", function () {
        const b = ficheStock.brouillon;
        b.quantite = Math.max(0, (parseFloat(champQuantite.value) || 0) + parseFloat(bouton.dataset.delta));
        champQuantite.value = Math.round(b.quantite * 10) / 10;
        majFicheStock();
    });
}
champQuantite.addEventListener("input", function () {
    ficheStock.brouillon.quantite = Math.max(0, parseFloat(champQuantite.value) || 0);
    majFicheStock();
});
champSeuil.addEventListener("input", function () {
    ficheStock.brouillon.seuil = champSeuil.value === "" ? null : Math.max(0, parseFloat(champSeuil.value) || 0);
    majFicheStock();
});

document.getElementById("btn-fs-jete").addEventListener("click", function () {
    const b = ficheStock.brouillon;
    if (stockCompte(b)) {
        b.quantite = 0;
        champQuantite.value = 0;
    } else {
        b.etat = "fini";
    }
    majFicheStock();
});

btnFsConfirmer.addEventListener("click", async function () {
    const p = ficheStock.produit;
    const b = ficheStock.brouillon;
    p.stock = stockCompte(b)
        ? {
            mode: b.mode,
            quantite: Math.max(0, b.quantite || 0),
            derniereQuantite: Math.max(b.derniereQuantite || 0, ficheStock.nouveau ? b.quantite || 0 : 0),
            dernierAchat: b.dernierAchat || null,
            seuil: b.seuil ?? null
        }
        : { mode: "etat", etat: b.etat || "plein" };
    ficheStock.nouveau = false;
    await activerStock();
    await sauverProduit(p);
    majBadges();
    afficherStock();
    fermerFenetre(fenetreFicheStock);
    afficherToast(`✓ ${p.nom} : ${texteQuantite(p)}`);
});

// "Vu" : on range le produit fini en bas de la liste (il reste dans la liste de courses)
document.getElementById("btn-fs-vu").addEventListener("click", async function () {
    const p = ficheStock.produit;
    const niveau = niveauStock(p);
    if (vuAuNiveauActuel(p)) {
        delete p.stock.vu; // annuler : il remonte en haut
    } else {
        p.stock.vu = niveau;
    }
    ficheStock.nouveau = false;
    await sauverProduit(p);
    majBadges();
    afficherStock();
    fermerFenetre(fenetreFicheStock);
    afficherToast(!p.stock.vu ? `↩ ${p.nom} remis en haut`
        : niveau === "fini" ? `👁 ${p.nom} rangé en bas` : `👁 ${p.nom} remis à sa place`);
});

document.getElementById("btn-fs-retirer").addEventListener("click", async function () {
    const p = ficheStock.produit;
    if (!confirm(`Ne plus suivre « ${p.nom} » dans le stock ?`)) {
        return;
    }
    delete p.stock;
    ficheStock.nouveau = false;
    await sauverProduit(p);
    majBadges();
    afficherStock();
    fermerFenetre(fenetreFicheStock);
});

document.getElementById("btn-fermer-fiche-stock").addEventListener("click", () => fermerFenetre(fenetreFicheStock));

// Fermer une fiche "nouveau produit au stock" sans confirmer = on annule
actionsFermeture.set(fenetreFicheStock, function () {
    if (ficheStock && ficheStock.nouveau) {
        delete ficheStock.produit.stock;
    }
    ficheStock = null;
});

// ---- Export du stock pour le projet Claude
function construireTexteStock() {
    const nomUtilisateur = document.querySelector(".nom-utilisateur").textContent.trim();
    const lignes = [];
    lignes.push(`STOCK — ${nomUtilisateur} — ${formaterDate(new Date())}`);
    lignes.push("Exporté depuis l'appli Suivi Repas (source unique du stock).");
    lignes.push("Colonnes : produit | quantité | état | kcal/100g | prot/100g | €/kg");
    lignes.push("");
    const tries = produitsSuivis().sort((a, b) => simplifier(a.nom).localeCompare(simplifier(b.nom), "fr"));
    const libelle = { ok: "ok", presque: "PRESQUE FINI", fini: "FINI" };
    const ligne = (p) => [
        colonne(p.nom, 28), colonne(texteQuantite(p), 13, true), colonne(libelle[niveauStock(p)] + (p.stock.aVerifier ? " ⚠" : ""), 13),
        colonne(p.kcal100 ?? "?", 6, true), colonne(p.prot100 ?? "?", 6, true), colonne((p.prixKg || 0).toFixed(2), 6, true)
    ].join(" | ");
    const aRacheter = tries.filter((p) => niveauStock(p) !== "ok");
    lignes.push(`=== À RACHETER (${aRacheter.length}) ===`);
    aRacheter.forEach((p) => lignes.push(ligne(p)));
    lignes.push("");
    const enStock = tries.filter((p) => niveauStock(p) === "ok");
    lignes.push(`=== EN STOCK (${enStock.length}) ===`);
    enStock.forEach((p) => lignes.push(ligne(p)));
    if (historiqueCourses.length > 0) {
        const derniere = historiqueCourses[historiqueCourses.length - 1];
        lignes.push("");
        lignes.push(`Dernières courses : ${derniere.date} — ${derniere.nbArticles} article(s) — ${derniere.total.toFixed(2)} €`);
    }
    lignes.push("");
    lignes.push("(? = valeur inconnue · ⚠ = j'ai mangé plus que la quantité notée : à vérifier)");
    return lignes.join("\n");
}

async function exporterStock(partager) {
    const blob = new Blob([construireTexteStock()], { type: "text/plain" });
    await livrerFichier(blob, `suivi-repas-stock-${formaterDate(new Date())}.txt`, partager);
}
document.getElementById("btn-stock-telecharger").addEventListener("click", () => exporterStock(false));
document.getElementById("btn-stock-partager").addEventListener("click", () => exporterStock(true));

// =====================================================================
// 6 terdecies. FAIRE LES COURSES
// =====================================================================
const fenetreCourses = document.getElementById("fenetre-courses");
const rechercheCourses = document.getElementById("courses-recherche");
const boiteSuggestionsCourses = document.getElementById("courses-suggestions");
const messageCourses = document.getElementById("message-courses");
let minuteurPanier = null;

function enGrammes(valeur, unite) {
    unite = (unite || "g").toLowerCase();
    if (unite === "kg" || unite === "l") {
        return valeur * 1000;
    }
    if (unite === "cl") {
        return valeur * 10;
    }
    return valeur; // g ou ml (1 ml ≈ 1 g)
}

// Poids d'un emballage d'après Open Food Facts ("500 g", "6 x 125 g", "1,5 L"…)
function poidsEmballage(produit) {
    const unite = (produit.product_quantity_unit || "g").toLowerCase();
    const nombre = parseFloat(produit.product_quantity);
    if (!isNaN(nombre) && nombre > 0 && ["g", "kg", "ml", "cl", "l"].includes(unite)) {
        return Math.round(enGrammes(nombre, unite));
    }
    const texte = String(produit.quantity || "").toLowerCase().replace(/,/g, ".");
    let m = texte.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(kg|g|cl|ml|l)\b/);
    if (m) {
        return Math.round(parseFloat(m[1]) * enGrammes(parseFloat(m[2]), m[3]));
    }
    m = texte.match(/(\d+(?:\.\d+)?)\s*(kg|g|cl|ml|l)\b/);
    if (m) {
        return Math.round(enGrammes(parseFloat(m[1]), m[2]));
    }
    return null;
}

function sauverPanier() {
    clearTimeout(minuteurPanier);
    minuteurPanier = setTimeout(() => ecrireDiversBDD("panier", panier), 300);
    majBadges();
}

function messageCourse(texte, type) {
    messageCourses.textContent = texte;
    messageCourses.className = "message-produit " + type;
}

function ouvrirCourses() {
    messageCourses.classList.add("cache");
    rechercheCourses.value = "";
    afficherCourses();
    ouvrirFenetre(fenetreCourses);
}

function ajouterAuPanier(infos) {
    // Même produit déjà dans le panier : +1 paquet
    const deja = panier.find((x) => (infos.code && x.code === infos.code) || simplifier(x.nom) === simplifier(infos.nom));
    if (deja) {
        const enPieces = (deja.unite || "poids") !== "poids";
        if (enPieces) {
            deja.pieces = (deja.pieces || 0) + 1;
        } else {
            deja.nb += 1;
        }
        const quantite = enPieces ? deja.pieces : deja.nb;
        deja.prix = deja.prixUnitaire ? Math.round(deja.prixUnitaire * quantite * 100) / 100 : deja.prix;
        sauverPanier();
        afficherCourses(deja);
        afficherToast(`+1 ${deja.nom} (×${quantite})`);
        return;
    }
    const p = trouverProduit(infos.code, infos.nom);
    const article = {
        id: Date.now() + "-" + Math.random().toString(36).slice(2, 7),
        code: infos.code || (p && p.code) || null,
        nom: p ? p.nom : infos.nom,
        connu: Boolean(p),
        kcal100: p ? p.kcal100 : infos.kcal100 ?? null,
        prot100: p ? p.prot100 : infos.prot100 ?? null,
        poidsPaquet: (p && p.poidsPaquet) || infos.poids || null,
        nb: 1,
        unite: uniteDe(p),
        pieces: 1,
        poidsPiece: (p && p.poidsPiece) || null,
        dechet: (p && p.dechet) || null,
        prix: null,
        prixUnitaire: null
    };
    panier.push(article);
    sauverPanier();
    afficherCourses(article);
    afficherToast("🛒 " + article.nom + " ajouté");
}

async function scanCourses(code) {
    messageCourse("Recherche du produit " + code + "…", "info-produit");
    const r = await infosCodeBarres(code);
    if (!r.code) {
        messageCourse(r.erreur, "erreur-produit");
        return;
    }
    if (navigator.vibrate) {
        navigator.vibrate(60);
    }
    if (r.erreur) {
        messageCourse(r.erreur.replace("Remplis à la main.", "Écris son nom dans le panier."), "erreur-produit");
        ajouterAuPanier({ code: r.code, nom: "Produit " + r.code });
        return;
    }
    messageCourses.classList.add("cache");
    ajouterAuPanier(r);
}

document.getElementById("btn-courses-scanner").addEventListener("click", () => ouvrirScanner(scanCourses));

rechercheCourses.addEventListener("input", function () {
    const texte = rechercheCourses.value.trim();
    const trouves = chercherProduits(texte, false);
    remplirSuggestions(boiteSuggestionsCourses, trouves, function (p) {
        rechercheCourses.value = "";
        cacherBoite(boiteSuggestionsCourses);
        ajouterAuPanier({ code: p.code, nom: p.nom });
    });
    // Toujours proposer de créer un nouveau produit avec ce nom
    if (texte !== "" && !trouves.some((p) => simplifier(p.nom) === simplifier(texte))) {
        const creer = document.createElement("button");
        creer.type = "button";
        creer.className = "suggestion suggestion-creer";
        creer.textContent = `＋ Nouveau produit « ${texte} »`;
        creer.addEventListener("pointerdown", function (e) {
            e.preventDefault();
            rechercheCourses.value = "";
            cacherBoite(boiteSuggestionsCourses);
            ajouterAuPanier({ nom: texte });
        });
        boiteSuggestionsCourses.appendChild(creer);
        boiteSuggestionsCourses.classList.remove("cache");
    }
});
rechercheCourses.addEventListener("blur", () => cacherPlusTard(rechercheCourses, boiteSuggestionsCourses));

function champPanier(article, cle, libelle, unite, quandChange) {
    const bloc = document.createElement("label");
    bloc.className = "champ-panier";
    const titre = document.createElement("span");
    titre.textContent = libelle;
    const ligne = document.createElement("span");
    ligne.className = "ligne-champ-panier";
    const champ = document.createElement("input");
    champ.type = cle === "nom" ? "text" : "number";
    if (cle !== "nom") {
        champ.inputMode = "decimal";
        champ.step = "any";
        champ.min = "0";
    }
    champ.placeholder = "--";
    champ.value = article[cle] ?? "";
    champ.addEventListener("input", function () {
        article[cle] = cle === "nom" ? champ.value : (champ.value === "" ? null : parseFloat(champ.value));
        quandChange();
    });
    ligne.appendChild(champ);
    if (unite) {
        const u = document.createElement("span");
        u.className = "unite";
        u.textContent = unite;
        ligne.appendChild(u);
    }
    bloc.append(titre, ligne);
    return bloc;
}

// Ce qu'un article du panier apporte : poids brut, poids mangeable, pièces
function quantitesAchat(a) {
    if ((a.unite || "poids") !== "poids") {
        const pieces = a.pieces || 0;
        return { pieces: pieces, brut: pieces * (a.poidsPiece || 0), mangeable: pieces * (a.poidsPiece || 0) };
    }
    const brut = (a.poidsPaquet || 0) * (a.nb || 0);
    const part = Math.min(90, Math.max(0, a.dechet || 0));
    return { pieces: 0, brut: brut, mangeable: brut * (1 - part / 100) };
}

function afficherCourses(articleAMettreEnAvant) {
    // --- Liste "À acheter" (d'après le stock)
    const listeAAcheter = document.getElementById("liste-a-acheter");
    listeAAcheter.innerHTML = "";
    const aAcheter = produitsARacheter().sort((a, b) => simplifier(a.nom).localeCompare(simplifier(b.nom), "fr"));
    document.getElementById("nb-a-acheter").textContent = aAcheter.length;
    if (aAcheter.length === 0) {
        listeAAcheter.innerHTML = '<p class="aide">Rien à racheter d\'après ton stock 👍</p>';
    }
    for (const p of aAcheter) {
        const dansPanier = panier.some((x) => (p.code && x.code === p.code) || simplifier(x.nom) === simplifier(p.nom));
        const ligne = document.createElement("button");
        ligne.type = "button";
        ligne.className = "a-acheter" + (dansPanier ? " coche" : "");
        ligne.innerHTML = `<span class="case">${dansPanier ? "✓" : ""}</span>`;
        const nom = document.createElement("span");
        nom.className = "nom-a-acheter";
        nom.textContent = p.nom;
        const etat = document.createElement("small");
        etat.textContent = niveauStock(p) === "fini" ? "fini" : "reste " + texteQuantite(p).toLowerCase();
        ligne.append(nom, etat);
        ligne.addEventListener("click", function () {
            if (!dansPanier) {
                ajouterAuPanier({ code: p.code, nom: p.nom });
            }
        });
        listeAAcheter.appendChild(ligne);
    }

    // --- Panier
    const conteneur = document.getElementById("panier");
    conteneur.innerHTML = "";
    if (panier.length === 0) {
        conteneur.innerHTML = '<p class="aide vide-centre">🛒 Panier vide. Scanne un produit ou tape son nom.</p>';
    }
    for (const article of panier.slice().reverse()) {
        const carte = document.createElement("div");
        carte.className = "carte-panier" + (article === articleAMettreEnAvant ? " nouvelle" : "");

        const entete = document.createElement("div");
        entete.className = "entete-carte";
        const titre = document.createElement("strong");
        titre.textContent = (article.code ? "▦ " : "🥕 ") + article.nom;
        const suppr = document.createElement("button");
        suppr.type = "button";
        suppr.className = "suppr-ingredient";
        suppr.textContent = "✕";
        suppr.setAttribute("aria-label", "Retirer du panier");
        suppr.addEventListener("click", function () {
            panier.splice(panier.indexOf(article), 1);
            sauverPanier();
            afficherCourses();
        });
        entete.append(titre, suppr);
        carte.appendChild(entete);

        const resume = document.createElement("p");
        resume.className = "resume-carte";
        const majResume = () => {
            const q = quantitesAchat(article);
            let texte;
            if ((article.unite || "poids") !== "poids") {
                texte = `${q.pieces || 0} pièce(s)` + (q.mangeable > 0 ? ` · ${Math.round(q.mangeable)} g` : " · poids d'une pièce à indiquer");
            } else if (q.brut > 0) {
                const g = (x) => (x >= 1000 ? (x / 1000).toFixed(2) + " kg" : Math.round(x) + " g");
                texte = g(q.brut) + (article.dechet > 0 ? ` → ${g(q.mangeable)} mangeables (−${article.dechet} %)` : "");
            } else {
                texte = "poids inconnu (suivi plein / fini)";
            }
            if (article.prix > 0 && q.mangeable > 0) {
                texte += ` · ${(article.prix / (q.mangeable / 1000)).toFixed(2)} €/kg`;
            }
            resume.textContent = texte;
            majTotalPanier();
            sauverPanier();
        };

        // 3 façons de compter : au poids, à la pièce, à la pièce pesée
        const choixUnite = document.createElement("div");
        choixUnite.className = "choix-mode choix-unite petit";
        for (const [cle, texte] of [["poids", "⚖️ Poids"], ["piece", "🔢 Pièce"], ["piece-pesee", "🍌 Pesée"]]) {
            const bouton = document.createElement("button");
            bouton.type = "button";
            bouton.className = "mode" + ((article.unite || "poids") === cle ? " actif" : "");
            bouton.textContent = texte;
            bouton.addEventListener("click", function () {
                article.unite = cle;
                article.prixUnitaire = null;
                sauverPanier();
                afficherCourses();
            });
            choixUnite.appendChild(bouton);
        }
        carte.appendChild(choixUnite);

        const grille = document.createElement("div");
        grille.className = "grille-panier";
        if (!article.connu) {
            const champNom = champPanier(article, "nom", "Nom", "", majResume);
            champNom.classList.add("pleine-largeur");
            grille.appendChild(champNom);
        }
        const enPieces = (article.unite || "poids") !== "poids";
        const quantiteDe = () => (enPieces ? article.pieces : article.nb) || 0;
        const majPrixDepuisQuantite = function () {
            if (article.prixUnitaire && quantiteDe() > 0) {
                article.prix = Math.round(article.prixUnitaire * quantiteDe() * 100) / 100;
                const champPrix = carte.querySelector(".champ-prix input");
                if (champPrix) {
                    champPrix.value = article.prix;
                }
            }
            majResume();
        };
        if (enPieces) {
            grille.appendChild(champPanier(article, "pieces", "Pièces", "pc", majPrixDepuisQuantite));
            grille.appendChild(champPanier(article, "poidsPiece", "Poids / pièce", "g", majResume));
        } else {
            grille.appendChild(champPanier(article, "poidsPaquet", "Poids / paquet", "g", majResume));
            grille.appendChild(champPanier(article, "nb", "Nombre", "×", majPrixDepuisQuantite));
        }
        const blocPrix = champPanier(article, "prix", "Prix payé", "€", function () {
            article.prixUnitaire = article.prix && quantiteDe() ? article.prix / quantiteDe() : null;
            majResume();
        });
        blocPrix.classList.add("champ-prix");
        grille.appendChild(blocPrix);
        if (!enPieces) {
            const blocDechet = champPanier(article, "dechet", "Part jetée (épluchures)", "%", majResume);
            blocDechet.classList.add("pleine-largeur", "champ-dechet");
            grille.appendChild(blocDechet);
        }
        carte.append(grille, resume);
        majResume();
        conteneur.appendChild(carte);
    }
    majTotalPanier();

    // --- Historique
    const listeHistorique = document.getElementById("liste-historique");
    listeHistorique.innerHTML = "";
    if (historiqueCourses.length === 0) {
        listeHistorique.innerHTML = '<p class="aide">Pas encore de courses validées.</p>';
    }
    for (const c of historiqueCourses.slice().reverse().slice(0, 30)) {
        const ligne = document.createElement("button");
        ligne.type = "button";
        ligne.className = "ligne-historique";
        ligne.innerHTML = `<span>${c.date}</span><span>${c.nbArticles} article${c.nbArticles > 1 ? "s" : ""}</span><strong>${c.total.toFixed(2)} € ›</strong>`;
        ligne.addEventListener("click", () => ouvrirFicheCourse(c));
        listeHistorique.appendChild(ligne);
    }
    if (historiqueCourses.length > 0) {
        const mois = formaterDate(new Date()).slice(0, 7);
        const totalMois = historiqueCourses.filter((c) => c.date.startsWith(mois)).reduce((t, c) => t + c.total, 0);
        const bilan = document.createElement("p");
        bilan.className = "plat-total";
        bilan.textContent = `Ce mois-ci : ${totalMois.toFixed(2)} €`;
        listeHistorique.appendChild(bilan);
    }
}

function majTotalPanier() {
    const total = panier.reduce((t, a) => t + (a.prix || 0), 0);
    document.getElementById("panier-nb").textContent = `${panier.length} article${panier.length > 1 ? "s" : ""}`;
    document.getElementById("panier-total").textContent = total.toFixed(2) + " €";
    document.getElementById("btn-valider-courses").disabled = panier.length === 0;
}

document.getElementById("btn-valider-courses").addEventListener("click", async function () {
    const sansNom = panier.find((a) => !a.nom || a.nom.trim() === "" || /^Produit \d+$/.test(a.nom));
    if (sansNom && !confirm(`« ${sansNom.nom || "sans nom"} » n'a pas de vrai nom. Valider quand même ?`)) {
        return;
    }
    const sansPrix = panier.filter((a) => !a.prix).length;
    if (sansPrix && !confirm(`${sansPrix} article(s) sans prix. Valider quand même ?`)) {
        return;
    }

    const date = formaterDate(new Date());
    await activerStock();
    let total = 0;
    for (const a of panier) {
        const q = quantitesAchat(a);
        const unite = a.unite || "poids";
        let p = trouverProduit(a.code, a.nom);
        if (!p) {
            p = { nom: a.nom.trim(), code: a.code || null, kcal100: a.kcal100 ?? null, prot100: a.prot100 ?? null, prixKg: 0, photoId: null, maj: date };
            produits.push(p);
        }
        if (a.code && !p.code) {
            p.code = a.code;
        }
        // Façon de compter, poids d'une pièce, part jetée : gardés dans le produit
        const ancienneUnite = uniteDe(p);
        p.unite = unite;
        if (unite === "poids") {
            if (a.poidsPaquet) {
                p.poidsPaquet = a.poidsPaquet;
            }
            p.dechet = Math.min(90, Math.max(0, a.dechet || 0));
        } else if (a.poidsPiece) {
            p.poidsPiece = a.poidsPiece;
        }
        convertirStock(p, ancienneUnite);
        // Prix au kilo de la partie MANGEABLE (après épluchage)
        if (a.prix > 0 && q.mangeable > 0) {
            p.prixKg = Math.round((a.prix / (q.mangeable / 1000)) * 100) / 100;
            p.maj = date;
        }
        // Ajout au stock : grammes mangeables, ou pièces
        const ajout = unite === "poids" ? q.mangeable : q.pieces;
        const mode = unite === "poids" ? "grammes" : "pieces";
        if (ajout > 0 && (!p.stock || p.stock.mode === mode)) {
            const avant = p.stock ? Math.max(0, p.stock.quantite) : 0;
            p.stock = {
                mode: mode,
                quantite: Math.round((avant + ajout) * 10) / 10,
                derniereQuantite: Math.round((avant + ajout) * 10) / 10,
                dernierAchat: Math.round(ajout * 10) / 10,
                seuil: p.stock ? p.stock.seuil ?? null : null
            };
        } else if (ajout > 0 && p.stock && p.stock.mode === "etat") {
            p.stock = { mode: mode, quantite: ajout, derniereQuantite: ajout, dernierAchat: ajout, seuil: null };
        } else {
            p.stock = { mode: "etat", etat: "plein" };
        }
        await sauverProduit(p);
        total += a.prix || 0;
    }

    historiqueCourses.push({
        date: date,
        nbArticles: panier.length,
        total: Math.round(total * 100) / 100,
        articles: panier.map(function (a) {
            const q = quantitesAchat(a);
            const ligne = { nom: a.nom, grammes: Math.round(q.mangeable), prix: a.prix || 0 };
            if (a.code) {
                ligne.code = a.code;
            }
            if ((a.unite || "poids") !== "poids") {
                ligne.pieces = q.pieces;
            }
            return ligne;
        })
    });
    await ecrireDiversBDD("historique-courses", historiqueCourses);
    const nb = panier.length;
    panier = [];
    clearTimeout(minuteurPanier);
    await ecrireDiversBDD("panier", panier);
    majBadges();
    afficherCourses();
    afficherToast(`✓ ${nb} article(s) rangés dans le stock · ${total.toFixed(2)} €`);
});

document.getElementById("btn-fermer-courses").addEventListener("click", () => fermerFenetre(fenetreCourses));

// =====================================================================
// 6 quattuordecies. Modifier ou supprimer une course de l'historique
// =====================================================================
const fenetreFicheCourse = document.getElementById("fenetre-fiche-course");
const btnFcConfirmer = document.getElementById("btn-fc-confirmer");
let courseOuverte = null; // { original, brouillon }

function ouvrirFicheCourse(course) {
    courseOuverte = { original: course, brouillon: JSON.parse(JSON.stringify(course)) };
    document.getElementById("fc-date").value = course.date;
    afficherFicheCourse();
    ouvrirFenetre(fenetreFicheCourse);
}

function afficherFicheCourse() {
    const b = courseOuverte.brouillon;
    const conteneur = document.getElementById("fc-articles");
    conteneur.innerHTML = "";
    (b.articles || []).forEach(function (a, k) {
        const ligne = document.createElement("div");
        ligne.className = "ligne-ingredient";
        const nom = document.createElement("span");
        nom.className = "nom-ingredient";
        nom.textContent = a.nom + (a.pieces ? ` (${a.pieces} pc)` : a.grammes ? ` (${a.grammes} g)` : "");
        const prix = document.createElement("input");
        prix.type = "number";
        prix.inputMode = "decimal";
        prix.step = "any";
        prix.min = "0";
        prix.placeholder = "--";
        prix.value = a.prix || "";
        prix.addEventListener("input", function () {
            a.prix = parseFloat(prix.value) || 0;
            majTotalFicheCourse();
        });
        const euro = document.createElement("span");
        euro.className = "unite";
        euro.textContent = "€";
        const suppr = document.createElement("button");
        suppr.type = "button";
        suppr.className = "suppr-ingredient";
        suppr.textContent = "✕";
        suppr.setAttribute("aria-label", "Retirer " + a.nom);
        suppr.addEventListener("click", function () {
            b.articles.splice(k, 1);
            afficherFicheCourse();
        });
        ligne.append(nom, prix, euro, suppr);
        conteneur.appendChild(ligne);
    });
    if (!b.articles || b.articles.length === 0) {
        conteneur.innerHTML = '<p class="aide">Aucun article (ancienne course ou tous retirés).</p>';
    }
    majTotalFicheCourse();
}

function majTotalFicheCourse() {
    const b = courseOuverte.brouillon;
    const avecDetail = b.articles && b.articles.length > 0;
    if (avecDetail) {
        b.total = Math.round(b.articles.reduce((t, a) => t + (a.prix || 0), 0) * 100) / 100;
        b.nbArticles = b.articles.length;
    }
    b.date = document.getElementById("fc-date").value || b.date;
    document.getElementById("fc-total").textContent = `Total : ${b.total.toFixed(2)} € · ${b.nbArticles} article(s)`;
    btnFcConfirmer.disabled = JSON.stringify(b) === JSON.stringify(courseOuverte.original);
}

document.getElementById("fc-date").addEventListener("input", majTotalFicheCourse);
document.getElementById("btn-fermer-fiche-course").addEventListener("click", () => fermerFenetre(fenetreFicheCourse));

btnFcConfirmer.addEventListener("click", async function () {
    const index = historiqueCourses.indexOf(courseOuverte.original);
    if (index < 0) {
        return;
    }
    // Les articles retirés : on propose de les enlever aussi du stock
    const retires = (courseOuverte.original.articles || []).filter(
        (a) => !courseOuverte.brouillon.articles.some((x) => x.nom === a.nom && (x.code || null) === (a.code || null))
    );
    if (retires.length > 0 && confirm(`Retirer aussi du stock ce qui avait été acheté (${retires.map((a) => a.nom).join(", ")}) ?`)) {
        await retirerDuStock(retires);
    }
    historiqueCourses[index] = courseOuverte.brouillon;
    historiqueCourses.sort((x, y) => x.date.localeCompare(y.date));
    await ecrireDiversBDD("historique-courses", historiqueCourses);
    fermerFenetre(fenetreFicheCourse);
    afficherCourses();
    afficherToast("✓ Course modifiée");
});

document.getElementById("btn-fc-supprimer").addEventListener("click", async function () {
    const c = courseOuverte.original;
    if (!confirm(`Supprimer la course du ${c.date} (${c.total.toFixed(2)} €) de l'historique ?`)) {
        return;
    }
    if ((c.articles || []).length > 0 && confirm("Retirer aussi du stock ce qui avait été acheté ?\n(OK = oui, Annuler = garder le stock tel quel)")) {
        await retirerDuStock(c.articles);
    }
    historiqueCourses.splice(historiqueCourses.indexOf(c), 1);
    await ecrireDiversBDD("historique-courses", historiqueCourses);
    fermerFenetre(fenetreFicheCourse);
    afficherCourses();
    afficherToast("🗑 Course supprimée");
});

// Enlève du stock les quantités d'une course (grammes ou pièces)
async function retirerDuStock(articles) {
    for (const a of articles) {
        const p = trouverProduit(a.code, a.nom);
        if (!p || !stockCompte(p.stock)) {
            continue;
        }
        const quantite = p.stock.mode === "pieces" ? (a.pieces || 0) : (a.grammes || 0);
        p.stock.quantite = Math.max(0, p.stock.quantite - quantite);
        await sauverProduit(p);
    }
    majBadges();
}

// =====================================================================
// Pas de barre de remplissage automatique (mots de passe, cartes, adresses)
// au-dessus du clavier : on le demande pour chaque case, même celles créées plus tard
// =====================================================================
function sansRemplissageAuto(racine) {
    for (const champ of racine.querySelectorAll("input:not([type=file]), textarea")) {
        champ.setAttribute("autocomplete", "off");
        champ.setAttribute("autocorrect", "off");
        if (!champ.name) {
            champ.name = "sr-" + Math.random().toString(36).slice(2, 8); // nom unique : rien à proposer
        }
    }
}
sansRemplissageAuto(document);
new MutationObserver(function (changements) {
    for (const c of changements) {
        for (const n of c.addedNodes) {
            if (n.nodeType === 1) {
                if (n.matches && n.matches("input, textarea")) {
                    sansRemplissageAuto(n.parentElement || document);
                } else {
                    sansRemplissageAuto(n);
                }
            }
        }
    }
}).observe(document.body, { childList: true, subtree: true });

// =====================================================================
// 7. Ajout d'un repas
// =====================================================================
btnAjouterRepas.addEventListener("click", async function () {
    repas.push(nouveauRepas("repas " + (repas.length + 1)));
    await sauvegarder();
    mettreAJourSelectRepas();
    selectRepas.value = repas.length - 1;
    afficher();
});

// =====================================================================
// 8. Photo du repas
// =====================================================================

// Réduit la photo (max 1600 px) pour qu'elle reste légère mais nette
async function compresserPhoto(fichier) {
    const image = await createImageBitmap(fichier, { imageOrientation: "from-image" });
    const tailleMax = 1600;
    const ratio = Math.min(1, tailleMax / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * ratio);
    canvas.height = Math.round(image.height * ratio);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Promise((resoudre) => canvas.toBlob(resoudre, "image/jpeg", 0.85));
}

// Cible des photos : { type: "repas", m } ou { type: "produit", id }
let ciblePhoto = null;
let indexGalerie = 0;

function idsPhotosCible() {
    if (!ciblePhoto) {
        return [];
    }
    if (ciblePhoto.type === "repas") {
        return repas[ciblePhoto.m] ? photosDe(repas[ciblePhoto.m]) : [];
    }
    if (ciblePhoto.type === "plat") {
        return platEdite ? platEdite.photoIds : [];
    }
    const p = produitParId(ciblePhoto.id);
    return p && p.photoId ? [p.photoId] : [];
}

function oublierUrl(photoId) {
    if (urlsPhotos.has(photoId)) {
        URL.revokeObjectURL(urlsPhotos.get(photoId));
        urlsPhotos.delete(photoId);
    }
}

// source : "camera" (appareil photo) ou "galerie" (plusieurs photos déjà prises)
function prendrePhoto(cible, source) {
    ciblePhoto = cible;
    const input = source === "galerie" ? inputPhotoGalerie : inputPhoto;
    input.value = "";
    input.click();
}

async function recevoirPhotos(fichiers) {
    if (!ciblePhoto || fichiers.length === 0) {
        return;
    }
    try {
        // Nouveau produit pas encore enregistré : la photo attend le "Confirmer"
        if (ciblePhoto.type === "nouveau-produit") {
            const blob = await compresserPhoto(fichiers[0]);
            if (photoEnAttente) {
                URL.revokeObjectURL(photoEnAttente.url);
            }
            photoEnAttente = { blob: blob, url: URL.createObjectURL(blob) };
            majPhotoProduit();
            majBoutonProduit();
            return;
        }
        for (const fichier of fichiers) {
            const id = await ajouterPhotoBDD(await compresserPhoto(fichier));
            if (ciblePhoto.type === "plat") {
                platEdite.photoIds.push(id);
                platEdite.photosAjoutees.push(id);
                continue;
            }
            if (ciblePhoto.type === "repas") {
                photosDe(repas[ciblePhoto.m]).push(id);
            } else {
                // un produit n'a qu'une photo : la nouvelle remplace l'ancienne
                const p = produitParId(ciblePhoto.id);
                if (p.photoId) {
                    await supprimerPhotoBDD(p.photoId);
                    oublierUrl(p.photoId);
                }
                p.photoId = id;
                await sauverProduit(p);
                break;
            }
        }
        if (ciblePhoto.type === "repas") {
            await sauvegarder();
            afficher();
        } else if (ciblePhoto.type === "plat") {
            majBoutonPhotosPlat();
        } else {
            majPhotoProduit();
            afficherListeProduits();
        }
        indexGalerie = idsPhotosCible().length - 1;
        if (!fenetrePhoto.classList.contains("cache")) {
            majGalerie();
        }
        afficherInfoStockage();
    } catch (e) {
        alert("Impossible d'enregistrer la photo : " + e.message);
    }
}

inputPhoto.addEventListener("change", () => recevoirPhotos([...inputPhoto.files]));
inputPhotoGalerie.addEventListener("change", () => recevoirPhotos([...inputPhotoGalerie.files]));

function ouvrirGalerie(cible, index = 0) {
    ciblePhoto = cible;
    indexGalerie = index;
    majGalerie();
    ouvrirFenetre(fenetrePhoto);
}

function majGalerie() {
    const ids = idsPhotosCible();
    if (ids.length === 0) {
        fermerFenetre(fenetrePhoto);
        return;
    }
    indexGalerie = Math.max(0, Math.min(indexGalerie, ids.length - 1));
    chargerImage(photoGrande, ids[indexGalerie]);
    document.getElementById("photo-compteur").textContent = ids.length > 1 ? `${indexGalerie + 1} / ${ids.length}` : "";
    document.getElementById("btn-photo-prec").classList.toggle("invisible", ids.length <= 1);
    document.getElementById("btn-photo-suiv").classList.toggle("invisible", ids.length <= 1);
    // Pour un produit, "Galerie" sert à remplacer l'unique photo
    document.getElementById("btn-photo-camera").textContent = ciblePhoto.type === "repas" ? "📷 + Photo" : "📷 Remplacer";
    document.getElementById("btn-photo-galerie").textContent = ciblePhoto.type === "repas" ? "🖼️ + Galerie" : "🖼️ Galerie";
}

document.getElementById("btn-photo-prec").addEventListener("click", function () {
    const n = idsPhotosCible().length;
    indexGalerie = (indexGalerie - 1 + n) % n;
    majGalerie();
});
document.getElementById("btn-photo-suiv").addEventListener("click", function () {
    const n = idsPhotosCible().length;
    indexGalerie = (indexGalerie + 1) % n;
    majGalerie();
});
document.getElementById("btn-photo-camera").addEventListener("click", () => prendrePhoto(ciblePhoto, "camera"));
document.getElementById("btn-photo-galerie").addEventListener("click", () => prendrePhoto(ciblePhoto, "galerie"));
document.getElementById("btn-fermer-photo").addEventListener("click", () => fermerFenetre(fenetrePhoto));

document.getElementById("btn-supprimer-photo").addEventListener("click", async function () {
    const ids = idsPhotosCible();
    const id = ids[indexGalerie];
    if (id === undefined || !confirm("Supprimer cette photo ?")) {
        return;
    }
    if (ciblePhoto.type === "plat") {
        // Pour un plat, la suppression n'est faite qu'à l'enregistrement du plat
        ids.splice(indexGalerie, 1);
        platEdite.photosRetirees.push(id);
        majBoutonPhotosPlat();
        majGalerie();
        return;
    }
    if (ciblePhoto.type === "repas") {
        ids.splice(indexGalerie, 1);
        await sauvegarder();
        afficher();
    } else {
        const p = produitParId(ciblePhoto.id);
        p.photoId = null;
        await sauverProduit(p);
        majPhotoProduit();
        afficherListeProduits();
    }
    await supprimerPhotoBDD(id);
    oublierUrl(id);
    majGalerie();
    afficherInfoStockage();
});

// =====================================================================
// 9. Scanner de code-barres + Open Food Facts
// =====================================================================
let fluxCamera = null;
let minuteurScan = null;

// Fonction appelée avec le code trouvé (formulaire d'ajout ou fiche produit)
let quandCodeTrouve = null;

async function ouvrirScanner(action) {
    quandCodeTrouve = action;
    ouvrirFenetre(fenetreScanner);
    inputCodeManuel.value = "";

    if (!("BarcodeDetector" in window)) {
        videoScanner.classList.add("cache");
        texteScanner.textContent = "Le scan automatique n'est pas disponible ici. Tape le code-barres.";
        return;
    }

    try {
        fluxCamera = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" } },
            audio: false
        });
    } catch (e) {
        videoScanner.classList.add("cache");
        texteScanner.textContent = "Caméra refusée ou indisponible. Tape le code-barres.";
        return;
    }

    videoScanner.classList.remove("cache");
    texteScanner.textContent = "Vise le code-barres…";
    videoScanner.srcObject = fluxCamera;
    await videoScanner.play();

    const detecteur = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] });

    async function analyser() {
        if (!fluxCamera) {
            return;
        }
        try {
            const codes = await detecteur.detect(videoScanner);
            if (codes.length > 0) {
                const code = codes[0].rawValue;
                if (navigator.vibrate) {
                    navigator.vibrate(80);
                }
                fermerScanner();
                quandCodeTrouve(code);
                return;
            }
        } catch (e) {
            // image pas encore prête : on réessaie
        }
        minuteurScan = setTimeout(analyser, 250);
    }
    analyser();
}

function arreterCamera() {
    clearTimeout(minuteurScan);
    if (fluxCamera) {
        for (const piste of fluxCamera.getTracks()) {
            piste.stop();
        }
        fluxCamera = null;
    }
    videoScanner.srcObject = null;
}

// La caméra s'arrête aussi quand on ferme avec le bouton retour
actionsFermeture.set(fenetreScanner, arreterCamera);

function fermerScanner() {
    fermerFenetre(fenetreScanner);
}

function arrondir(nombre) {
    return Math.round(nombre * 10) / 10;
}

// Cherche un code-barres : d'abord dans MES produits (marche sans internet), puis sur Open Food Facts
async function infosCodeBarres(code) {
    code = String(code).trim();
    if (!/^\d{6,14}$/.test(code)) {
        return { erreur: "Code-barres invalide." };
    }
    const local = produits.find((p) => p.code === code);
    if (local) {
        return {
            code, local: true, nom: local.nom, kcal100: local.kcal100, prot100: local.prot100,
            prixKg: local.prixKg, poids: local.poidsPaquet || null
        };
    }

    const annulation = new AbortController();
    const delai = setTimeout(() => annulation.abort(), 10000);
    try {
        const adresse = `https://world.openfoodfacts.org/api/v2/product/${code}.json`
            + "?fields=product_name,product_name_fr,brands,nutriments,quantity,product_quantity,product_quantity_unit";
        const reponse = await fetch(adresse, { signal: annulation.signal });
        const donnees = await reponse.json();
        if (donnees.status !== 1 || !donnees.product) {
            return { code, erreur: "Produit introuvable (" + code + "). Remplis à la main." };
        }
        const produit = donnees.product;
        const n = produit.nutriments || {};
        const nom = produit.product_name_fr || produit.product_name || "Produit " + code;
        const marque = produit.brands ? produit.brands.split(",")[0].trim() : "";
        let kcal = n["energy-kcal_100g"];
        if (kcal === undefined && n["energy-kj_100g"] !== undefined) {
            kcal = n["energy-kj_100g"] / 4.184;
        } else if (kcal === undefined && n["energy_100g"] !== undefined) {
            kcal = n["energy_100g"] / 4.184; // energy_100g est en kJ
        }
        const proteines = n["proteins_100g"];
        return {
            code,
            poids: poidsEmballage(produit),
            nom: marque ? `${nom} (${marque})` : nom,
            kcal100: kcal !== undefined ? arrondir(kcal) : undefined,
            prot100: proteines !== undefined ? arrondir(proteines) : undefined
        };
    } catch (e) {
        return { code, erreur: "Pas de connexion ou serveur lent. Remplis à la main." };
    } finally {
        clearTimeout(delai);
    }
}

// Scan depuis la fenêtre "Nouvel article"
async function remplirFormulaireDepuisCode(code) {
    afficherMessageProduit("Recherche du produit " + code + "…", "info-produit");
    const r = await infosCodeBarres(code);
    codeArticle = r.code || null; // gardé même si introuvable : le produit sera retrouvé au prochain scan
    if (r.erreur) {
        afficherMessageProduit(r.erreur, "erreur-produit");
        return;
    }
    effacerErreurs();
    inputAliment.value = r.nom;
    mettreAJourBoutonEffacer();
    inputCalories.value = r.kcal100 !== undefined ? r.kcal100 : "";
    inputProteines.value = r.prot100 !== undefined ? r.prot100 : "";
    if (r.local && r.prixKg) {
        inputPrixKg.value = r.prixKg;
    }
    produitFormulaire = r.local ? trouverProduit(r.code, r.nom) : null;
    champPieces.value = 1;
    majPiecesFormulaire(true);
    if (r.kcal100 === undefined || r.prot100 === undefined) {
        afficherMessageProduit("Produit trouvé, mais il manque des valeurs : complète à la main.", "erreur-produit");
    } else {
        afficherMessageProduit("✓ " + r.nom + (r.local ? " (dans tes produits)" : "") + " — indique les grammes.", "ok-produit");
    }
    inputGrammes.focus();
}

document.getElementById("btn-scanner").addEventListener("click", () => ouvrirScanner(remplirFormulaireDepuisCode));
document.getElementById("btn-fermer-scanner").addEventListener("click", fermerScanner);
document.getElementById("btn-code-manuel").addEventListener("click", function () {
    const code = inputCodeManuel.value;
    fermerScanner();
    quandCodeTrouve(code);
});

// =====================================================================
// 10. Exporter / importer une sauvegarde (fichier .json)
// =====================================================================
function blobVersTexte(blob) {
    return new Promise(function (resoudre, rejeter) {
        const lecteur = new FileReader();
        lecteur.onload = () => resoudre(lecteur.result);
        lecteur.onerror = () => rejeter(lecteur.error);
        lecteur.readAsDataURL(blob);
    });
}

// Enregistre un fichier.
// - Sur PC (Chrome/Edge) : une fenêtre demande OÙ l'enregistrer.
// - Sur Android : le fichier va dans Téléchargements, sauf si Chrome est réglé
//   pour demander l'emplacement (Paramètres > Téléchargements).
async function telechargerFichier(blob, nomFichier) {
    if (window.showSaveFilePicker) {
        try {
            const extension = nomFichier.slice(nomFichier.lastIndexOf("."));
            const poignee = await window.showSaveFilePicker({
                suggestedName: nomFichier,
                types: [{ description: "Fichier Suivi Repas", accept: { [blob.type || "text/plain"]: [extension] } }]
            });
            const ecriture = await poignee.createWritable();
            await ecriture.write(blob);
            await ecriture.close();
            return;
        } catch (e) {
            if (e.name === "AbortError") {
                return; // fenêtre fermée sans choisir
            }
            // sinon : on passe au téléchargement classique
        }
    }
    const lien = document.createElement("a");
    lien.href = URL.createObjectURL(blob);
    lien.download = nomFichier;
    document.body.appendChild(lien);
    lien.click();
    lien.remove();
    setTimeout(() => URL.revokeObjectURL(lien.href), 10000);
}

// Donne un fichier à l'utilisateur : partage (Drive, WhatsApp, mail…) ou téléchargement.
// Chrome Android ne partage que certains types de fichiers (.txt oui, .json non) :
// les fichiers à partager sont donc toujours envoyés en .txt.
async function livrerFichier(blob, nomFichier, partager) {
    if (!partager) {
        await telechargerFichier(blob, nomFichier);
        return;
    }
    const nomPartage = nomFichier.replace(/\.json$/, ".txt");
    const fichier = new File([blob], nomPartage, { type: "text/plain" });

    if (navigator.canShare && navigator.canShare({ files: [fichier] })) {
        try {
            await navigator.share({ files: [fichier] });
            return;
        } catch (e) {
            if (e.name === "AbortError") {
                return; // l'utilisateur a fermé la fenêtre de partage
            }
        }
    }
    // Partage refusé ou impossible : on télécharge à la place
    await telechargerFichier(blob, nomFichier);
    alert("Le partage n'a pas marché sur ce téléphone. Le fichier a été mis dans Téléchargements : "
        + "tu peux l'envoyer sur Drive depuis l'appli Drive (bouton + puis Importer).");
}

// Garde seulement les jours de la période choisie
// periode : "jour" (jour affiché), "3", "7", "30" (derniers jours) ou "tout"
function filtrerJours(tousLesJours, periode) {
    let jours;
    let titre;
    let suffixe;

    if (periode === "jour") {
        const date = formaterDate(dateCourante);
        jours = tousLesJours.filter((j) => j.date === date);
        titre = date;
        suffixe = date;
    } else if (periode === "tout") {
        jours = tousLesJours.slice();
        titre = "tout l'historique";
        suffixe = "tout-" + formaterDate(new Date());
    } else {
        const nbJours = parseInt(periode, 10);
        const debut = new Date();
        debut.setDate(debut.getDate() - (nbJours - 1));
        const dateDebut = formaterDate(debut);
        const dateFin = formaterDate(new Date());
        jours = tousLesJours.filter((j) => j.date >= dateDebut && j.date <= dateFin);
        titre = `${dateDebut} → ${dateFin} (${nbJours} derniers jours)`;
        suffixe = `${nbJours}-jours-${dateFin}`;
    }

    jours.sort((a, b) => a.date.localeCompare(b.date));
    return { jours, titre, suffixe };
}

// =====================================================================
// Fenêtre "Sauvegarde et export" : on choisit le format, la période et le contenu
// =====================================================================
const fenetreDonnees = document.getElementById("fenetre-donnees");
let ongletExport = "json";

const CASES = {
    json: [
        { cle: "repas", texte: "🍽 Repas" },
        { cle: "photos", texte: "📷 Photos", parent: "repas" },
        { cle: "recettes", texte: "📖 Recettes", parent: "repas" },
        { cle: "produits", texte: "🥫 Produits" },
        { cle: "stock", texte: "📦 Stock" },
        { cle: "plats", texte: "🍲 Plats" },
        { cle: "courses", texte: "🛒 Courses" }
    ],
    txt: [
        { cle: "suivi", texte: "📊 Suivi (totaux par jour)" },
        { cle: "repas", texte: "🍽 Repas en détail" },
        { cle: "recettes", texte: "📖 Recettes" },
        { cle: "produits", texte: "🥫 Produits" },
        { cle: "stock", texte: "📦 Stock" },
        { cle: "plats", texte: "🍲 Plats" },
        { cle: "courses", texte: "🛒 Courses" }
    ]
};
// Ce qui est coché (gardé pendant que l'appli est ouverte)
const coches = {
    json: { repas: true, photos: true, recettes: true, produits: true, stock: true, plats: true, courses: true },
    txt: { suivi: true, repas: true, recettes: false, produits: false, stock: false, plats: false, courses: false }
};
const periodes = { json: "tout", txt: "jour" };

function afficherCases() {
    const conteneur = document.getElementById("cases-contenu");
    conteneur.innerHTML = "";
    for (const c of CASES[ongletExport]) {
        const bouton = document.createElement("button");
        bouton.type = "button";
        const desactive = c.parent && !coches[ongletExport][c.parent];
        bouton.className = "case-contenu" + (coches[ongletExport][c.cle] && !desactive ? " cochee" : "") + (c.parent ? " sous-case" : "");
        bouton.disabled = desactive;
        bouton.innerHTML = '<span class="coche">✓</span>';
        bouton.append(c.texte);
        bouton.addEventListener("click", function () {
            coches[ongletExport][c.cle] = !coches[ongletExport][c.cle];
            afficherCases();
        });
        conteneur.appendChild(bouton);
    }
    const tout = document.createElement("button");
    tout.type = "button";
    tout.className = "case-tout";
    const toutCoche = CASES[ongletExport].every((c) => coches[ongletExport][c.cle]);
    tout.textContent = toutCoche ? "Tout décocher" : "Tout cocher";
    tout.addEventListener("click", function () {
        for (const c of CASES[ongletExport]) {
            coches[ongletExport][c.cle] = !toutCoche;
        }
        afficherCases();
    });
    conteneur.appendChild(tout);
}

// Les cases réellement actives (une sous-case ne compte que si sa case parente est cochée)
function choixActifs(onglet) {
    const choix = {};
    for (const c of CASES[onglet]) {
        choix[c.cle] = Boolean(coches[onglet][c.cle] && (!c.parent || coches[onglet][c.parent]));
    }
    return choix;
}

function changerOnglet(onglet) {
    periodes[ongletExport] = document.getElementById("select-periode-export").value;
    ongletExport = onglet;
    document.getElementById("onglet-json").classList.toggle("actif", onglet === "json");
    document.getElementById("onglet-txt").classList.toggle("actif", onglet === "txt");
    document.getElementById("btn-importer").classList.toggle("cache", onglet !== "json");
    document.getElementById("select-periode-export").value = periodes[onglet];
    afficherCases();
}

document.getElementById("onglet-json").addEventListener("click", () => changerOnglet("json"));
document.getElementById("onglet-txt").addEventListener("click", () => changerOnglet("txt"));
document.getElementById("select-periode-export").addEventListener("change", function () {
    periodes[ongletExport] = this.value;
});

function ouvrirDonnees() {
    afficherInfoStockage();
    changerOnglet(ongletExport);
    ouvrirFenetre(fenetreDonnees);
}
document.getElementById("btn-fermer-donnees").addEventListener("click", () => fermerFenetre(fenetreDonnees));

function nomDuFichier(prefixe, choix, toutesLesCases, suffixe, extension) {
    const coches = Object.keys(choix).filter((k) => choix[k]);
    const partie = coches.length === toutesLesCases ? "complete" : coches.join("-");
    return `suivi-repas-${prefixe}-${partie}-${suffixe}.${extension}`;
}

async function exporter(partager) {
    const choix = choixActifs(ongletExport);
    if (!Object.values(choix).some(Boolean)) {
        afficherToast("Coche au moins une case");
        return;
    }
    const periode = document.getElementById("select-periode-export").value;
    try {
        if (ongletExport === "json") {
            const { blob, suffixe } = await construireSauvegarde(periode, choix);
            await livrerFichier(blob, nomDuFichier("sauvegarde", choix, CASES.json.length, suffixe, "json"), partager);
        } else {
            const { texte, suffixe } = await construireTexte(periode, choix);
            const blob = new Blob([texte], { type: "text/plain" });
            await livrerFichier(blob, nomDuFichier("lisible", choix, CASES.txt.length, suffixe, "txt"), partager);
        }
    } catch (e) {
        alert("Erreur pendant l'export : " + e.message);
    }
}

document.getElementById("btn-export-telecharger").addEventListener("click", () => exporter(false));
document.getElementById("btn-export-partager").addEventListener("click", () => exporter(true));

// Les boutons "Partager" n'apparaissent que si le téléphone sait partager des fichiers
if (!navigator.canShare) {
    for (const btn of document.querySelectorAll(".btn-partager")) {
        btn.classList.add("cache");
    }
}

// ---- Sauvegarde .json (réimportable)
async function construireSauvegarde(periode, choix) {
    const { jours, suffixe } = filtrerJours(await lireTousLesJours(), periode);
    const idsPhotos = new Set();

    let joursExport = [];
    if (choix.repas) {
        joursExport = jours.map((jour) => ({
            date: jour.date,
            repas: (jour.repas || []).map(function (r) {
                const copie = { ...r };
                copie.photoIds = choix.photos ? photosDe({ ...r }).slice() : [];
                delete copie.photoId;
                if (!choix.recettes) {
                    delete copie.recette;
                }
                copie.photoIds.forEach((id) => idsPhotos.add(id));
                return copie;
            })
        }));
    }

    // Produits et stock : toujours en entier (pas de période)
    let produitsExport = [];
    if (choix.produits || choix.stock) {
        produitsExport = (await lireTousProduitsBDD())
            .filter((p) => choix.produits || p.stock)
            .map(function (p) {
                const copie = { ...p };
                if (!choix.stock) {
                    delete copie.stock;
                }
                if (!choix.produits || !choix.photos) {
                    copie.photoId = choix.produits && coches.json.photos ? copie.photoId : null;
                }
                if (copie.photoId) {
                    idsPhotos.add(copie.photoId);
                }
                return copie;
            });
    }

    const photosTexte = [];
    for (const photo of await lireToutesLesPhotos()) {
        if (idsPhotos.has(photo.id)) {
            photosTexte.push({ id: photo.id, image: await blobVersTexte(photo.blob) });
        }
    }

    const platsExport = choix.plats ? await lireTousPlatsBDD() : [];
    if (coches.json.photos) {
        platsExport.forEach((pl) => (pl.photoIds || []).forEach((id) => idsPhotos.add(id)));
    } else {
        platsExport.forEach((pl) => { pl.photoIds = []; });
    }
    // (les photos des plats sont ajoutées à la liste avant de lire les photos)
    const photosPlats = [];
    for (const photo of await lireToutesLesPhotos()) {
        if (idsPhotos.has(photo.id) && !photosTexte.some((x) => x.id === photo.id)) {
            photosPlats.push({ id: photo.id, image: await blobVersTexte(photo.blob) });
        }
    }
    photosTexte.push(...photosPlats);

    const sauvegarde = {
        application: "suivi-repas",
        version: 4,
        exporteLe: new Date().toISOString(),
        periode: periode,
        contenu: choix,
        jours: joursExport,
        produits: produitsExport,
        plats: platsExport,
        panier: choix.courses ? panier : [],
        historiqueCourses: choix.courses ? historiqueCourses : [],
        reglages: reglages,
        photos: photosTexte
    };
    return { blob: new Blob([JSON.stringify(sauvegarde)], { type: "application/json" }), suffixe };
}

// ---- Fichier lisible .txt
function colonne(texte, largeur, aDroite) {
    texte = String(texte);
    if (texte.length > largeur) {
        texte = texte.slice(0, largeur - 1) + "…";
    }
    return aDroite ? texte.padStart(largeur) : texte.padEnd(largeur);
}

function ligneTableau(nom, g, kcal100, prot100, prixKg, kcal, prot, prix) {
    return colonne(nom, 26) + " | " + colonne(g, 5, true)
        + " | " + colonne(kcal100, 6, true) + " | " + colonne(prot100, 6, true) + " | " + colonne(prixKg, 6, true)
        + " | " + colonne(kcal, 6, true) + " | " + colonne(prot, 5, true) + " | " + colonne(prix, 5, true);
}

function totalArticles(articles) {
    let kcal = 0;
    let prot = 0;
    let prix = 0;
    for (const a of articles) {
        kcal += (a.grammes * (a.kcal100 || 0)) / 100;
        prot += (a.grammes * (a.prot100 || 0)) / 100;
        prix += (a.grammes * (a.prixKg || 0)) / 1000;
    }
    return { kcal, prot, prix };
}

async function construireTexte(periode, choix) {
    const { jours, titre: titrePeriode, suffixe } = filtrerJours(await lireTousLesJours(), periode);
    const nomUtilisateur = document.querySelector(".nom-utilisateur").textContent.trim();
    const joursRemplis = jours.filter((j) => (j.repas || []).some((r) => r.articles && r.articles.length));
    const L = [];
    L.push(`SUIVI REPAS — ${nomUtilisateur}`);
    L.push(`Période : ${titrePeriode} · exporté le ${formaterDate(new Date())}`);
    L.push("");

    // 📊 Suivi : une ligne par jour
    if (choix.suivi) {
        L.push("==================== 📊 SUIVI ====================");
        L.push(colonne("Date", 10) + " | " + colonne("Repas", 5, true) + " | " + colonne("kcal", 6, true)
            + " | " + colonne("prot g", 6, true) + " | " + colonne("€", 6, true));
        let sK = 0;
        let sP = 0;
        let sE = 0;
        for (const jour of joursRemplis) {
            const repasRemplis = jour.repas.filter((r) => r.articles && r.articles.length);
            const t = totalArticles(repasRemplis.flatMap((r) => r.articles));
            sK += t.kcal;
            sP += t.prot;
            sE += t.prix;
            L.push(colonne(jour.date, 10) + " | " + colonne(repasRemplis.length, 5, true) + " | " + colonne(t.kcal.toFixed(0), 6, true)
                + " | " + colonne(t.prot.toFixed(1), 6, true) + " | " + colonne(t.prix.toFixed(2), 6, true));
        }
        if (joursRemplis.length === 0) {
            L.push("Aucun repas sur cette période.");
        } else {
            const n = joursRemplis.length;
            L.push(`Moyenne sur ${n} jour(s) : ${(sK / n).toFixed(0)} kcal | ${(sP / n).toFixed(1)} g prot | ${(sE / n).toFixed(2)} €`);
        }
        L.push("");
    }

    // 🍽 Repas en détail
    if (choix.repas) {
        L.push("==================== 🍽 REPAS ====================");
        L.push("Colonnes : aliment | grammes | kcal/100g | prot/100g | €/kg | kcal | prot (g) | €");
        if (joursRemplis.length === 0) {
            L.push("Aucun repas sur cette période.");
        }
        for (const jour of joursRemplis) {
            L.push("");
            L.push(`---------- ${jour.date} ----------`);
            for (const r of jour.repas.filter((x) => x.articles && x.articles.length)) {
                const nbPhotos = photosDe({ ...r }).length;
                const titre = (r.note || "").split("\n")[0].trim();
                L.push(`-- ${r.nom}${titre ? " : " + titre : ""}${nbPhotos ? ` (${nbPhotos} photo${nbPhotos > 1 ? "s" : ""})` : ""} --`);
                if (r.note && r.note.trim().includes("\n")) {
                    L.push("Note : " + r.note.trim().replace(/\n/g, " / "));
                }
                if (r.chrono && tempsChrono(r) > 0) {
                    L.push("Temps de cuisine : " + dureeLisible(tempsChrono(r)) + (r.chrono.debut ? " (en cours)" : ""));
                }
                L.push(ligneTableau("Aliment", "g", "kc/100", "pr/100", "€/kg", "kcal", "prot", "€"));
                for (const a of r.articles) {
                    L.push(ligneTableau(a.nom, a.grammes, a.kcal100, a.prot100, (a.prixKg || 0).toFixed(2),
                        ((a.grammes * a.kcal100) / 100).toFixed(1), ((a.grammes * a.prot100) / 100).toFixed(1),
                        ((a.grammes * (a.prixKg || 0)) / 1000).toFixed(2)));
                }
                const t = totalArticles(r.articles);
                L.push(ligneTableau("Sous-total", "", "", "", "", t.kcal.toFixed(1), t.prot.toFixed(1), t.prix.toFixed(2)));
            }
            const tj = totalArticles(jour.repas.flatMap((r) => r.articles || []));
            L.push(ligneTableau("TOTAL DU JOUR", "", "", "", "", tj.kcal.toFixed(1), tj.prot.toFixed(1), tj.prix.toFixed(2)));
        }
        L.push("");
    }

    // 📖 Recettes des repas de la période
    if (choix.recettes) {
        L.push("==================== 📖 RECETTES ====================");
        let nb = 0;
        for (const jour of jours) {
            for (const r of jour.repas || []) {
                if (r.recette && r.recette.trim()) {
                    nb++;
                    const titre = (r.note || "").split("\n")[0].trim();
                    L.push("");
                    L.push(`---------- ${jour.date} · ${r.nom}${titre ? " : " + titre : ""} ----------`);
                    L.push(r.recette.trim());
                }
            }
        }
        if (nb === 0) {
            L.push("Aucune recette sur cette période.");
        }
        L.push("");
    }

    // 🥫 Produits
    if (choix.produits) {
        L.push("==================== 🥫 PRODUITS ====================");
        L.push(colonne("Produit", 28) + " | " + colonne("kcal/100", 8, true) + " | " + colonne("prot/100", 8, true)
            + " | " + colonne("€/kg", 7, true) + " | code-barres");
        const tries = produits.slice().sort((x, y) => simplifier(x.nom).localeCompare(simplifier(y.nom), "fr"));
        for (const pr of tries) {
            L.push(colonne(pr.nom, 28) + " | " + colonne(pr.kcal100 ?? "?", 8, true) + " | " + colonne(pr.prot100 ?? "?", 8, true)
                + " | " + colonne((pr.prixKg || 0).toFixed(2), 7, true) + " | " + (pr.code || "-"));
        }
        L.push("");
    }

    // 📦 Stock (même contenu que l'export de la page Stock)
    if (choix.stock) {
        L.push("==================== 📦 STOCK ====================");
        L.push(...construireTexteStock().split("\n").slice(1));
        L.push("");
    }

    // 🍲 Plats
    if (choix.plats) {
        L.push("==================== 🍲 PLATS ====================");
        if (plats.length === 0) {
            L.push("Aucun plat.");
        }
        for (const plat of plats.slice().sort((x, y) => simplifier(x.nom).localeCompare(simplifier(y.nom), "fr"))) {
            const ingredients = plat.ingredients.map(valeursActuelles);
            L.push("");
            L.push(`-- ${plat.nom} : ${totaux(ingredients)} --`);
            for (const ing of ingredients) {
                L.push(`  • ${ing.nom} : ${ing.grammes} g`);
            }
            if (plat.recette) {
                L.push("  Recette : " + plat.recette.replace(/\n/g, "\n  "));
            }
        }
        L.push("");
    }

    // 🛒 Courses de la période
    if (choix.courses) {
        L.push("==================== 🛒 COURSES ====================");
        const dates = new Set(jours.map((j) => j.date));
        const courses = periode === "tout" ? historiqueCourses : historiqueCourses.filter((c) => dates.has(c.date) || c.date >= (jours[0] || {}).date);
        if (courses.length === 0) {
            L.push("Aucune course validée sur cette période.");
        }
        let total = 0;
        for (const c of courses) {
            total += c.total;
            L.push(`${c.date} — ${c.nbArticles} article(s) — ${c.total.toFixed(2)} €`);
            for (const a of c.articles || []) {
                L.push(`  • ${a.nom}${a.grammes ? " · " + a.grammes + " g" : ""}${a.prix ? " · " + a.prix.toFixed(2) + " €" : ""}`);
            }
        }
        if (courses.length > 0) {
            L.push(`Total : ${total.toFixed(2)} €`);
        }
        if (panier.length > 0) {
            L.push(`(Panier en cours, pas encore validé : ${panier.length} article(s))`);
        }
        L.push("");
    }

    return { texte: L.join("\n"), suffixe };
}

// ---- Importer une sauvegarde .json (seulement ce qui est coché)
document.getElementById("btn-importer").addEventListener("click", function () {
    inputImport.value = "";
    inputImport.click();
});

inputImport.addEventListener("change", async function () {
    const fichier = inputImport.files[0];
    if (!fichier) {
        return;
    }

    let sauvegarde;
    try {
        sauvegarde = JSON.parse(await fichier.text());
    } catch (e) {
        alert(`« ${fichier.name} » n'est pas une sauvegarde.\n\n`
            + "Choisis un fichier « suivi-repas-sauvegarde-… ». Les fichiers « lisible » (.txt de l'onglet Lisible) ne peuvent pas être importés.");
        return;
    }
    if (!sauvegarde || sauvegarde.application !== "suivi-repas" || !Array.isArray(sauvegarde.jours)) {
        alert(`« ${fichier.name} » n'est pas une sauvegarde de Suivi Repas.`);
        return;
    }

    const choix = choixActifs("json");
    const dates = sauvegarde.jours.map((j) => j.date).sort();
    const lignes = [];
    if (choix.repas && dates.length) {
        lignes.push(`🍽 ${dates.length} jour(s) de repas (${dates[0]} → ${dates[dates.length - 1]})`
            + (choix.photos ? " avec photos" : "") + (choix.recettes ? " et recettes" : ""));
    }
    const prodFichier = sauvegarde.produits || [];
    if (choix.produits && prodFichier.length) {
        lignes.push(`🥫 ${prodFichier.length} produit(s)`);
    }
    if (choix.stock && prodFichier.some((x) => x.stock)) {
        lignes.push(`📦 le stock de ${prodFichier.filter((x) => x.stock).length} produit(s)`);
    }
    if (choix.plats && (sauvegarde.plats || []).length) {
        lignes.push(`🍲 ${sauvegarde.plats.length} plat(s)`);
    }
    if (choix.courses && ((sauvegarde.historiqueCourses || []).length || (sauvegarde.panier || []).length)) {
        lignes.push(`🛒 ${(sauvegarde.historiqueCourses || []).length} course(s)` + ((sauvegarde.panier || []).length ? " + le panier" : ""));
    }
    if (lignes.length === 0) {
        alert("Rien à importer : ce fichier ne contient pas les éléments cochés.");
        return;
    }
    if (!confirm("Importer :\n• " + lignes.join("\n• ") + "\n\nLes jours déjà présents avec la même date seront remplacés.")) {
        return;
    }

    try {
        // Photos utiles seulement
        const photosVoulues = new Set();
        if (choix.repas && choix.photos) {
            sauvegarde.jours.forEach((j) => (j.repas || []).forEach((r) => photosDe(r).forEach((id) => photosVoulues.add(id))));
        }
        if (choix.plats && coches.json.photos) {
            (sauvegarde.plats || []).forEach((pl) => (pl.photoIds || []).forEach((id) => photosVoulues.add(id)));
        }
        if (choix.produits && coches.json.photos) {
            prodFichier.forEach((x) => x.photoId && photosVoulues.add(x.photoId));
        }
        const correspondance = new Map();
        for (const photo of sauvegarde.photos || []) {
            if (photosVoulues.has(photo.id)) {
                const blob = await (await fetch(photo.image)).blob();
                correspondance.set(photo.id, await ajouterPhotoBDD(blob));
            }
        }
        const nouvelId = (ancien) => correspondance.get(ancien) || null;

        // Repas
        if (choix.repas) {
            sauvegarde.jours.sort((x, y) => x.date.localeCompare(y.date));
            for (const jour of sauvegarde.jours) {
                const existant = await lireJour(jour.date);
                (jour.repas || []).forEach(function (r, k) {
                    const ancien = existant && existant.repas ? existant.repas[k] : null;
                    r.photoIds = choix.photos ? photosDe(r).map(nouvelId).filter((id) => id !== null) : (ancien ? photosDe(ancien) : []);
                    if (!choix.recettes) {
                        r.recette = ancien ? ancien.recette || "" : "";
                    }
                });
                await ecrireJour(jour.date, jour.repas || []);
            }
        }

        // Produits et/ou stock
        if (choix.produits || choix.stock) {
            for (const sp of prodFichier) {
                const photo = sp.photoId ? nouvelId(sp.photoId) : null;
                let existant = trouverProduit(sp.code, sp.nom);
                if (!existant && !choix.produits && !sp.stock) {
                    continue;
                }
                if (!existant) {
                    existant = { ...sp, photoId: null };
                    delete existant.id;
                    delete existant.stock;
                    produits.push(existant);
                } else if (choix.produits && (!existant.maj || (sp.maj && sp.maj >= existant.maj))) {
                    existant.kcal100 = sp.kcal100;
                    existant.prot100 = sp.prot100;
                    existant.prixKg = sp.prixKg;
                    existant.maj = sp.maj;
                }
                if (!existant.code && sp.code) {
                    existant.code = sp.code;
                }
                if (photo && !existant.photoId) {
                    existant.photoId = photo;
                } else if (photo) {
                    await supprimerPhotoBDD(photo);
                }
                if (choix.stock && sp.stock) {
                    existant.stock = sp.stock;
                }
                await sauverProduit(existant);
            }
        }
        if (choix.produits && choix.repas) {
            for (const jour of sauvegarde.jours) {
                for (const r of jour.repas || []) {
                    for (const art of r.articles || []) {
                        await enregistrerProduit(art, jour.date);
                    }
                }
            }
        }
        if (choix.stock && sauvegarde.reglages && sauvegarde.reglages.stockDepuis && !reglages.stockDepuis) {
            reglages.stockDepuis = sauvegarde.reglages.stockDepuis;
            await ecrireDiversBDD("reglages", reglages);
        }

        // Plats (même nom = remplacé)
        if (choix.plats) {
            for (const sp of sauvegarde.plats || []) {
                const existant = plats.find((x) => simplifier(x.nom) === simplifier(sp.nom));
                const plat = { ...sp };
                plat.photoIds = coches.json.photos
                    ? (sp.photoIds || []).map(nouvelId).filter((id) => id !== null)
                    : (existant && existant.photoIds ? existant.photoIds : []);
                if (existant) {
                    plat.id = existant.id;
                } else {
                    delete plat.id;
                }
                await ecrirePlatBDD(plat);
            }
            await chargerPlats();
        }

        // Courses : historique fusionné + panier si le tien est vide
        if (choix.courses) {
            const deja = new Set(historiqueCourses.map((c) => c.date + "|" + c.total));
            for (const c of sauvegarde.historiqueCourses || []) {
                if (!deja.has(c.date + "|" + c.total)) {
                    historiqueCourses.push(c);
                }
            }
            historiqueCourses.sort((x, y) => x.date.localeCompare(y.date));
            await ecrireDiversBDD("historique-courses", historiqueCourses);
            if (panier.length === 0 && (sauvegarde.panier || []).length) {
                panier = sauvegarde.panier;
                await ecrireDiversBDD("panier", panier);
            }
        }

        majBadges();
        await chargerJour();
        afficherInfoStockage();
        alert("Import terminé ✓\n• " + lignes.join("\n• "));
    } catch (e) {
        alert("Erreur pendant l'import : " + e.message);
    }
});

// =====================================================================
// 11. Navigation entre les jours
// =====================================================================
let numeroChargement = 0;

async function chargerJour() {
    const ceChargement = ++numeroChargement;
    const date = formaterDate(dateCourante);
    document.getElementById("date-affichage").textContent = date;

    const donnees = await lireJour(date);
    if (ceChargement !== numeroChargement) {
        return; // un autre jour a été demandé entre-temps
    }

    for (const url of urlsPhotos.values()) {
        URL.revokeObjectURL(url);
    }
    urlsPhotos.clear();

    repas.length = 0;
    repasOuverts.clear();
    fermerRecette();
    if (donnees && donnees.repas && donnees.repas.length > 0) {
        repas.push(...donnees.repas);
    } else {
        repas.push(nouveauRepas("repas 1"));
    }
    for (const r of repas) {
        photosDe(r);
    }

    mettreAJourSelectRepas();
    afficher();
}

document.getElementById("btn-jour-prec").addEventListener("click", function () {
    dateCourante.setDate(dateCourante.getDate() - 1);
    chargerJour();
});

document.getElementById("btn-jour-suiv").addEventListener("click", function () {
    dateCourante.setDate(dateCourante.getDate() + 1);
    chargerJour();
});

// Quand on revient sur l'appli après minuit, on passe au nouveau jour
document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible") {
        return;
    }
    const aujourdhui = formaterDate(new Date());
    if (aujourdhui !== jourReel) {
        const afficheAujourdhui = formaterDate(dateCourante) === jourReel;
        jourReel = aujourdhui;
        if (afficheAujourdhui) {
            dateCourante = new Date();
            chargerJour();
        }
    }
});

// =====================================================================
// 12. Démarrage
// =====================================================================
async function demarrer() {
    try {
        bdd = await ouvrirBDD();
        await migrerAnciennesDonnees();
        await chargerProduits();
        await chargerPlats();
        await chargerDivers();
        await chargerJour();
        protegerStockage();
    } catch (e) {
        alert("Impossible d'ouvrir la base de données : " + e.message);
    }

    if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("sw.js").catch(function (e) {
            console.log("Service worker non enregistré :", e);
        });
    }
}

demarrer();
