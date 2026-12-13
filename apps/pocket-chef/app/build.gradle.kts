plugins {
    id("stefs.android-app")
    alias(libs.plugins.kotlin.serialization)
}

val defaultPocketChefServerUrl = (
    providers.gradleProperty("pocketChefDefaultServerUrl").orNull
        ?: System.getenv("POCKET_CHEF_DEFAULT_SERVER_URL")
        ?: "https://raspberrypi.tail9b71e5.ts.net:8787"
).trim().replace("\"", "\\\"")

android {
    namespace = "com.pocketchef.demo"

    buildFeatures {
        buildConfig = true
    }

    defaultConfig {
        applicationId = "com.pocketchef.demo"
        versionCode = 3
        versionName = "0.3.0-demo"
        buildConfigField(
            "String",
            "DEFAULT_POCKET_CHEF_SERVER_URL",
            "\"$defaultPocketChefServerUrl\"",
        )
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material.icons.extended)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.okhttp)

    testImplementation(libs.junit)
    testImplementation(libs.kotlin.test)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.mockwebserver)

    debugImplementation(libs.androidx.ui.tooling)
}
