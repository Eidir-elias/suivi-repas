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

// =====================================================================
// 3. Base de données IndexedDB (stockée dans la mémoire du téléphone)
//    - "jours"  : { date: "2026-11-25", repas: [...] }
//    - "photos" : { id: 1, blob: <image> }
// =====================================================================
let bdd = null;

function ouvrirBDD() {
    return new Promise(function (resoudre, rejeter) {
        const demande = indexedDB.open("suivi-repas", 1);
        demande.onupgradeneeded = function () {
            const base = demande.result;
            base.createObjectStore("jours", { keyPath: "date" });
            base.createObjectStore("photos", { keyPath: "id", autoIncrement: true });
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

function ouvrirFenetre(fenetre) {
    if (!fenetre.classList.contains("cache")) {
        return; // déjà ouverte
    }
    fenetre.classList.remove("cache");
    pileFenetres.push(fenetre);
    history.pushState({ fenetre: fenetre.id }, "");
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

// Ferme la fenêtre depuis un bouton de l'appli (on retire aussi l'étape d'historique)
function fermerFenetre(fenetre) {
    if (fenetre.classList.contains("cache")) {
        return;
    }
    cacherFenetre(fenetre);
    retoursAIgnorer++;
    history.back();
}

window.addEventListener("popstate", function () {
    if (retoursAIgnorer > 0) {
        retoursAIgnorer--;
        return;
    }
    // Bouton retour d'Android : on ferme la fenêtre du dessus
    const fenetreDuDessus = pileFenetres[pileFenetres.length - 1];
    if (fenetreDuDessus) {
        cacherFenetre(fenetreDuDessus);
    }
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
        const aUnePhoto = Boolean(repas[m].photoId);
        btnPhoto.textContent = aUnePhoto ? "🖼️" : "📷";
        btnPhoto.title = aUnePhoto ? "Voir la photo" : "Prendre une photo";
        btnPhoto.addEventListener("click", function (e) {
            e.stopPropagation();
            if (repas[m].photoId) {
                ouvrirPhoto(m);
            } else {
                repasPourPhoto = m;
                inputPhoto.value = "";
                inputPhoto.click();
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

function viderFormulaire() {
    for (const input of tousLesInputs) {
        input.value = "";
    }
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

    return {
        nom: nomAliment.trim(),
        grammes: grammes,
        kcal100: kcal100,
        prot100: prot100,
        prixKg: prixKg
    };
}

// Bouton vert ✓ : ajoute ou enregistre les modifications
btnValiderArticle.addEventListener("click", async function () {
    const article = lireFormulaire();
    if (!article) {
        return;
    }
    const repasChoisi = parseInt(selectRepas.value, 10) || 0;

    // --- Mode ajout : on ajoute, on vide les champs, la fenêtre reste ouverte
    ajouterAuCatalogue(article, formaterDate(dateCourante));

    if (articleEnModification === null) {
        repas[repasChoisi].articles.push(article);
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
// 6 bis. Fiche d'un article (clic sur son nom)
// =====================================================================
const fenetreFiche = document.getElementById("fenetre-fiche");
let ficheOuverte = null; // { repas: m, article: i }

function ouvrirFiche(m, i) {
    const a = repas[m].articles[i];
    ficheOuverte = { repas: m, article: i };

    document.getElementById("fiche-nom").textContent = a.nom;
    document.getElementById("fiche-repas").textContent = `${repas[m].nom} · ${a.grammes} g`;
    document.getElementById("fiche-kcal100").textContent = a.kcal100 + " kcal";
    document.getElementById("fiche-prot100").textContent = a.prot100 + " g";
    document.getElementById("fiche-prixkg").textContent = a.prixKg.toFixed(2) + " €";
    document.getElementById("fiche-kcal").textContent = ((a.grammes * a.kcal100) / 100).toFixed(1) + " kcal";
    document.getElementById("fiche-prot").textContent = ((a.grammes * a.prot100) / 100).toFixed(1) + " g";
    document.getElementById("fiche-prix").textContent = ((a.grammes * a.prixKg) / 1000).toFixed(2) + " €";

    ouvrirFenetre(fenetreFiche);
}

document.getElementById("btn-fermer-fiche").addEventListener("click", () => fermerFenetre(fenetreFiche));

document.getElementById("btn-fiche-modifier").addEventListener("click", function () {
    const { repas: m, article: i } = ficheOuverte;
    fermerFenetre(fenetreFiche);
    ouvrirFormulaireModification(m, i);
});

document.getElementById("btn-fiche-supprimer").addEventListener("click", async function () {
    const { repas: m, article: i } = ficheOuverte;
    if (!confirm(`Supprimer « ${repas[m].articles[i].nom} » ?`)) {
        return;
    }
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
    const photoId = repas[m].photoId;
    repas.splice(m, 1);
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
        repas.push({ nom: "repas 1", articles: [], photoId: null });
    }
    for (let k = 0; k < repas.length; k++) {
        repas[k].nom = "repas " + (k + 1);
    }
    await sauvegarder();
    if (photoId) {
        await supprimerPhotoBDD(photoId);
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
const catalogue = new Map(); // nom simplifié -> dernières valeurs connues
const boiteSuggestions = document.getElementById("suggestions");

function simplifier(texte) {
    return texte.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
}

function ajouterAuCatalogue(article, date) {
    const cle = simplifier(article.nom);
    const existant = catalogue.get(cle);
    if (!existant || existant.date <= date) {
        catalogue.set(cle, {
            nom: article.nom,
            kcal100: article.kcal100,
            prot100: article.prot100,
            prixKg: article.prixKg,
            date: date
        });
    }
}

async function construireCatalogue() {
    catalogue.clear();
    for (const jour of await lireTousLesJours()) {
        for (const r of jour.repas || []) {
            for (const a of r.articles || []) {
                ajouterAuCatalogue(a, jour.date);
            }
        }
    }
}

function cacherSuggestions() {
    boiteSuggestions.classList.add("cache");
    boiteSuggestions.innerHTML = "";
}

function afficherSuggestions() {
    const recherche = simplifier(inputAliment.value);
    if (recherche === "") {
        cacherSuggestions();
        return;
    }
    const debutMot = [];
    const contient = [];
    for (const [cle, valeurs] of catalogue) {
        if (cle === recherche) {
            continue; // déjà écrit en entier
        }
        if (cle.startsWith(recherche)) {
            debutMot.push(valeurs);
        } else if (cle.includes(recherche)) {
            contient.push(valeurs);
        }
    }
    const resultats = debutMot.concat(contient).slice(0, 6);
    if (resultats.length === 0) {
        cacherSuggestions();
        return;
    }
    boiteSuggestions.innerHTML = "";
    for (const v of resultats) {
        const bouton = document.createElement("button");
        bouton.type = "button";
        bouton.className = "suggestion";
        const nom = document.createElement("strong");
        nom.textContent = v.nom;
        const details = document.createElement("small");
        details.textContent = `${v.kcal100} kcal · ${v.prot100} g prot`;
        bouton.append(nom, details);
        // pointerdown : avant que le champ perde le focus
        bouton.addEventListener("pointerdown", function (e) {
            e.preventDefault();
            choisirSuggestion(v);
        });
        boiteSuggestions.appendChild(bouton);
    }
    boiteSuggestions.classList.remove("cache");
}

function choisirSuggestion(v) {
    effacerErreurs();
    inputAliment.value = v.nom;
    inputCalories.value = v.kcal100;
    inputProteines.value = v.prot100;
    inputPrixKg.value = v.prixKg ? v.prixKg : "";
    mettreAJourBoutonEffacer();
    cacherSuggestions();
    inputGrammes.focus(); // les grammes restent à remplir
}

inputAliment.addEventListener("input", afficherSuggestions);
inputAliment.addEventListener("focus", afficherSuggestions);
inputAliment.addEventListener("blur", () => setTimeout(cacherSuggestions, 150));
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

    for (let ligne of texte.split(/\r?\n/)) {
        ligne = ligne.trim();
        if (ligne === "" || ligne.startsWith("```")) {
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
            continue; // phrase normale : on l'ignore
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
    return { blocs: blocs.filter((b) => b.articles.length > 0), ignorees: ignorees };
}

function ouvrirImportRepas() {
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
    selectRepasImport.value = repas[dernier] && repas[dernier].articles.length === 0 ? String(dernier) : "nouveau";
    texteImportRepas.value = "";
    messageImportRepas.classList.add("cache");
    ouvrirFenetre(fenetreImportRepas);
}

function messageImport(texte, type) {
    messageImportRepas.textContent = texte;
    messageImportRepas.className = "message-produit " + type;
}

document.getElementById("btn-ouvrir-import-repas").addEventListener("click", ouvrirImportRepas);
document.getElementById("btn-annuler-import-repas").addEventListener("click", () => fermerFenetre(fenetreImportRepas));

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
    const { blocs, ignorees } = analyserTexteClaude(texteImportRepas.value);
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
            repas.push({ nom: "repas " + (repas.length + 1), articles: [], photoId: null, note: "" });
            m = repas.length - 1;
        } else {
            m = parseInt(destination, 10);
        }
        if (premierRepas === null) {
            premierRepas = m;
        }
        for (const a of bloc.articles) {
            repas[m].articles.push(a);
            ajouterAuCatalogue(a, date);
            nbArticles++;
        }
        if (bloc.titre) {
            const note = repas[m].note || "";
            repas[m].note = note ? note + "\n" + bloc.titre : bloc.titre;
        }
        repasOuverts.add(m);
    }

    await sauvegarder();
    mettreAJourSelectRepas();
    selectRepas.value = premierRepas;
    afficher();
    fermerFenetre(fenetreImportRepas);
    alert(`✓ ${nbArticles} aliment(s) ajouté(s)`
        + (ignorees ? `\n${ignorees} ligne(s) ignorée(s) car incomplète(s).` : "")
        + "\nVérifie les grammes : tu peux tout modifier en appuyant sur le nom d'un aliment.");
});

// =====================================================================
// 7. Ajout d'un repas
// =====================================================================
btnAjouterRepas.addEventListener("click", async function () {
    repas.push({
        nom: "repas " + (repas.length + 1),
        articles: [],
        photoId: null,
        note: ""
    });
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

inputPhoto.addEventListener("change", async function () {
    const fichier = inputPhoto.files[0];
    if (!fichier || repasPourPhoto === null || !repas[repasPourPhoto]) {
        return;
    }
    try {
        const blob = await compresserPhoto(fichier);
        const nouvelId = await ajouterPhotoBDD(blob);
        const ancienId = repas[repasPourPhoto].photoId;

        repas[repasPourPhoto].photoId = nouvelId;
        await sauvegarder();

        if (ancienId) {
            await supprimerPhotoBDD(ancienId);
            if (urlsPhotos.has(ancienId)) {
                URL.revokeObjectURL(urlsPhotos.get(ancienId));
                urlsPhotos.delete(ancienId);
            }
        }
        fermerFenetre(fenetrePhoto);
        afficher();
        afficherInfoStockage();
    } catch (e) {
        alert("Impossible d'enregistrer la photo : " + e.message);
    }
});

function ouvrirPhoto(indexRepas) {
    repasPourPhoto = indexRepas;
    chargerImage(photoGrande, repas[indexRepas].photoId);
    ouvrirFenetre(fenetrePhoto);
}


document.getElementById("btn-fermer-photo").addEventListener("click", () => fermerFenetre(fenetrePhoto));

document.getElementById("btn-remplacer-photo").addEventListener("click", function () {
    if (!confirm("Es-tu sûr de vouloir remplacer cette photo ?")) {
        return;
    }
    inputPhoto.value = "";
    inputPhoto.click();
});

document.getElementById("btn-supprimer-photo").addEventListener("click", async function () {
    if (repasPourPhoto === null || !confirm("Supprimer cette photo ?")) {
        return;
    }
    const photoId = repas[repasPourPhoto].photoId;
    repas[repasPourPhoto].photoId = null;
    await sauvegarder();
    if (photoId) {
        await supprimerPhotoBDD(photoId);
    }
    fermerFenetre(fenetrePhoto);
    afficher();
    afficherInfoStockage();
});

// =====================================================================
// 9. Scanner de code-barres + Open Food Facts
// =====================================================================
let fluxCamera = null;
let minuteurScan = null;

async function ouvrirScanner() {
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
                chercherProduit(code);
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

async function chercherProduit(code) {
    code = String(code).trim();
    if (!/^\d{6,14}$/.test(code)) {
        afficherMessageProduit("Code-barres invalide.", "erreur-produit");
        return;
    }

    afficherMessageProduit("Recherche du produit " + code + "…", "info-produit");

    const annulation = new AbortController();
    const delai = setTimeout(() => annulation.abort(), 10000);

    try {
        const adresse = `https://world.openfoodfacts.org/api/v2/product/${code}.json`
            + "?fields=product_name,product_name_fr,brands,nutriments";
        const reponse = await fetch(adresse, { signal: annulation.signal });
        const donnees = await reponse.json();

        if (donnees.status !== 1 || !donnees.product) {
            afficherMessageProduit("Produit introuvable (" + code + "). Remplis à la main.", "erreur-produit");
            return;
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

        effacerErreurs();
        inputAliment.value = marque ? `${nom} (${marque})` : nom;
        mettreAJourBoutonEffacer();
        inputCalories.value = kcal !== undefined ? arrondir(kcal) : "";
        inputProteines.value = proteines !== undefined ? arrondir(proteines) : "";

        if (kcal === undefined || proteines === undefined) {
            afficherMessageProduit("Produit trouvé, mais il manque des valeurs : complète à la main.", "erreur-produit");
        } else {
            afficherMessageProduit("✓ " + inputAliment.value + " — indique les grammes.", "ok-produit");
        }
        inputGrammes.focus();
    } catch (e) {
        afficherMessageProduit("Pas de connexion ou serveur lent. Remplis à la main.", "erreur-produit");
    } finally {
        clearTimeout(delai);
    }
}

document.getElementById("btn-scanner").addEventListener("click", ouvrirScanner);
document.getElementById("btn-fermer-scanner").addEventListener("click", fermerScanner);
document.getElementById("btn-code-manuel").addEventListener("click", function () {
    const code = inputCodeManuel.value;
    fermerScanner();
    chercherProduit(code);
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

// ---- Sauvegarde complète (.json) ----
async function exporterSauvegarde(partager) {
    try {
        const periode = document.getElementById("select-periode-sauvegarde").value;
        const { jours, suffixe } = filtrerJours(await lireTousLesJours(), periode);

        if (jours.length === 0) {
            alert("Aucun jour enregistré sur cette période.");
            return;
        }

        // Seulement les photos des repas de la période
        const idsUtiles = new Set();
        for (const jour of jours) {
            for (const r of jour.repas || []) {
                if (r.photoId) {
                    idsUtiles.add(r.photoId);
                }
            }
        }
        const photosTexte = [];
        for (const photo of await lireToutesLesPhotos()) {
            if (idsUtiles.has(photo.id)) {
                photosTexte.push({ id: photo.id, image: await blobVersTexte(photo.blob) });
            }
        }

        const sauvegarde = {
            application: "suivi-repas",
            version: 1,
            exporteLe: new Date().toISOString(),
            periode: periode,
            jours: jours,
            photos: photosTexte
        };
        const blob = new Blob([JSON.stringify(sauvegarde)], { type: "application/json" });
        await livrerFichier(blob, `suivi-repas-sauvegarde-${suffixe}.json`, partager);
    } catch (e) {
        alert("Erreur pendant l'export : " + e.message);
    }
}

document.getElementById("btn-exporter").addEventListener("click", () => exporterSauvegarde(false));
document.getElementById("btn-partager-sauvegarde").addEventListener("click", () => exporterSauvegarde(true));

// ---- Résumé lisible (.txt) ----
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

async function construireResume(periode) {
    const { jours, titre: titrePeriode } = filtrerJours(await lireTousLesJours(), periode);

    const nomUtilisateur = document.querySelector(".nom-utilisateur").textContent.trim();
    const lignes = [];
    lignes.push(`SUIVI REPAS — ${nomUtilisateur}`);
    lignes.push(`Période : ${titrePeriode}`);
    lignes.push("Colonnes : aliment | grammes | kcal/100g | prot/100g | €/kg | kcal | prot (g) | €");
    lignes.push("");

    let joursAvecDonnees = 0;
    let sommeKcal = 0;
    let sommeProt = 0;
    let sommePrix = 0;

    for (const jour of jours) {
        const repasRemplis = (jour.repas || []).filter((r) => r.articles && r.articles.length > 0);
        if (repasRemplis.length === 0) {
            continue;
        }
        joursAvecDonnees++;
        let jourKcal = 0;
        let jourProt = 0;
        let jourPrix = 0;

        lignes.push(`==================== ${jour.date} ====================`);
        for (const r of repasRemplis) {
            let rKcal = 0;
            let rProt = 0;
            let rPrix = 0;
            lignes.push(`-- ${r.nom}${r.photoId ? " (avec photo)" : ""} --`);
            if (r.note && r.note.trim() !== "") {
                lignes.push("Note : " + r.note.trim().replace(/\n/g, " / "));
            }
            if (r.chrono && tempsChrono(r) > 0) {
                lignes.push("Temps de cuisine : " + dureeLisible(tempsChrono(r)) + (r.chrono.debut ? " (en cours)" : ""));
            }
            lignes.push(ligneTableau("Aliment", "g", "kc/100", "pr/100", "€/kg", "kcal", "prot", "€"));
            for (const a of r.articles) {
                const kcal = (a.grammes * a.kcal100) / 100;
                const prot = (a.grammes * a.prot100) / 100;
                const prix = (a.grammes * a.prixKg) / 1000;
                rKcal += kcal;
                rProt += prot;
                rPrix += prix;
                lignes.push(ligneTableau(a.nom, a.grammes, a.kcal100, a.prot100, (a.prixKg || 0).toFixed(2),
                    kcal.toFixed(1), prot.toFixed(1), prix.toFixed(2)));
            }
            lignes.push(ligneTableau("Sous-total " + r.nom, "", "", "", "", rKcal.toFixed(1), rProt.toFixed(1), rPrix.toFixed(2)));
            lignes.push("");
            jourKcal += rKcal;
            jourProt += rProt;
            jourPrix += rPrix;
        }
        lignes.push(ligneTableau("TOTAL DU JOUR", "", "", "", "", jourKcal.toFixed(1), jourProt.toFixed(1), jourPrix.toFixed(2)));
        lignes.push("");
        sommeKcal += jourKcal;
        sommeProt += jourProt;
        sommePrix += jourPrix;
    }

    if (joursAvecDonnees === 0) {
        lignes.push("Aucun repas enregistré sur cette période.");
    } else if (joursAvecDonnees > 1) {
        lignes.push("==================== BILAN ====================");
        lignes.push(`Jours avec des repas : ${joursAvecDonnees}`);
        lignes.push(`Total : ${sommeKcal.toFixed(0)} kcal | ${sommeProt.toFixed(1)} g prot | ${sommePrix.toFixed(2)} €`);
        lignes.push(`Moyenne par jour : ${(sommeKcal / joursAvecDonnees).toFixed(0)} kcal | `
            + `${(sommeProt / joursAvecDonnees).toFixed(1)} g prot | ${(sommePrix / joursAvecDonnees).toFixed(2)} €`);
    }

    return lignes.join("\n");
}

async function exporterResume(partager) {
    try {
        const periode = document.getElementById("select-periode").value;
        const texte = await construireResume(periode);
        const blob = new Blob([texte], { type: "text/plain" });
        const { suffixe } = filtrerJours([], periode);
        await livrerFichier(blob, `suivi-repas-resume-${suffixe}.txt`, partager);
    } catch (e) {
        alert("Erreur pendant la création du résumé : " + e.message);
    }
}

document.getElementById("btn-resume-telecharger").addEventListener("click", () => exporterResume(false));
document.getElementById("btn-resume-partager").addEventListener("click", () => exporterResume(true));

// Les boutons "Partager" n'apparaissent que si le téléphone sait partager des fichiers
if (!navigator.canShare) {
    for (const btn of document.querySelectorAll(".btn-partager")) {
        btn.classList.add("cache");
    }
}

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
        alert(`« ${fichier.name} » n'est pas une sauvegarde complète.\n\n`
            + "Choisis un fichier qui commence par « suivi-repas-sauvegarde ». "
            + "Les fichiers « suivi-repas-resume » ne peuvent pas être importés.");
        return;
    }
    if (!sauvegarde || sauvegarde.application !== "suivi-repas" || !Array.isArray(sauvegarde.jours)) {
        alert(`« ${fichier.name} » n'est pas une sauvegarde de Suivi Repas.`);
        return;
    }

    const dates = sauvegarde.jours.map((j) => j.date).sort();
    const plage = dates.length > 1 ? `du ${dates[0]} au ${dates[dates.length - 1]}` : `le ${dates[0]}`;
    if (!confirm(`Importer ${dates.length} jour(s) ${plage} ?\nLes jours déjà présents avec la même date seront remplacés.`)) {
        return;
    }

    try {
        // Les photos reçoivent de nouveaux numéros : on garde la correspondance
        const correspondance = new Map();
        for (const photo of sauvegarde.photos || []) {
            const blob = await (await fetch(photo.image)).blob();
            correspondance.set(photo.id, await ajouterPhotoBDD(blob));
        }

        for (const jour of sauvegarde.jours) {
            for (const r of jour.repas || []) {
                r.photoId = r.photoId ? (correspondance.get(r.photoId) || null) : null;
            }
            await ecrireJour(jour.date, jour.repas || []);
        }

        alert(`Import terminé ✓ (${dates.length} jour(s))`);
        await chargerJour();
        await construireCatalogue();
        afficherInfoStockage();
    } catch (e) {
        alert("Erreur pendant l'import : " + e.message);
    }
});

// Fenêtre "Sauvegarde et export"
const fenetreDonnees = document.getElementById("fenetre-donnees");
document.getElementById("btn-ouvrir-donnees").addEventListener("click", function () {
    afficherInfoStockage();
    ouvrirFenetre(fenetreDonnees);
});
document.getElementById("btn-fermer-donnees").addEventListener("click", () => fermerFenetre(fenetreDonnees));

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
    if (donnees && donnees.repas && donnees.repas.length > 0) {
        repas.push(...donnees.repas);
    } else {
        repas.push({ nom: "repas 1", articles: [], photoId: null });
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
        await chargerJour();
        await construireCatalogue();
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
