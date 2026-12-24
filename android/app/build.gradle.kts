import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// La clave de firma no va en el repo: se lee de android/firma.properties si existe.
val firma = rootProject.file("firma.properties").takeIf { it.exists() }
    ?.let { f -> Properties().apply { f.inputStream().use(::load) } }

android {
    namespace = "app.atomicsend"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.atomicsend"
        minSdk = 29
        targetSdk = 34
        val compilacion = (findProperty("compilacion") as String?)?.toInt() ?: 0
        versionCode = 2000 + compilacion
        versionName = "0.2.$compilacion"
        // Dónde mirar si hay versión nueva
        buildConfigField("String", "REPOSITORIO", "\"bc-builds/atomic-send\"")
        buildConfigField("String", "API", "\"https://api.github.com\"")
        testInstrumentationRunner = "app.atomicsend.Prueba"
    }
    buildFeatures.buildConfig = true
    // La interfaz es la misma que la del ordenador. Antes hay que montarla: npm run build
    sourceSets["main"].assets.srcDirs("../../dist/ui")

    if (firma != null) signingConfigs.create("propia") {
        storeFile = rootProject.file(firma.getProperty("archivo"))
        storePassword = firma.getProperty("clave")
        keyAlias = firma.getProperty("alias")
        keyPassword = firma.getProperty("clave")
    }
    buildTypes.getByName("debug") {
        buildConfigField("String", "API", "\"http://10.0.2.2:8124\"")   // el ordenador, visto desde el emulador: test/android.mjs
    }
    buildTypes.getByName("release") {
        isMinifyEnabled = false
        signingConfig = signingConfigs.findByName("propia") ?: signingConfigs.getByName("debug")
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions.jvmTarget = "17"
}

val interfaz = tasks.register("comprobarInterfaz") {
    val hay = rootProject.file("../dist/ui/app.js")
    doLast { check(hay.exists()) { "Falta la interfaz: ejecuta antes «npm run build» en la carpeta de arriba." } }
}
tasks.named("preBuild") { dependsOn(interfaz) }

dependencies {
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")   // leer el QR sin depender de Google
}
