package authorization;

import java.awt.Desktop;
import java.io.IOException;
import java.net.URI;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;

import enums.MessageType;
import main.Main;
import se.michaelthelin.spotify.SpotifyApi;
import se.michaelthelin.spotify.SpotifyHttpManager;
import se.michaelthelin.spotify.requests.authorization.authorization_code.AuthorizationCodeUriRequest;
import services.Console;

public class AuthenticationURI {
    private static final String CLIENT_ID = Main.config.clientID;
    private static final String CLIENT_SECRET = Main.config.clientSecret;
    private static final URI redirectUri = SpotifyHttpManager.makeUri(Main.config.webaddress + "auth.html");

    private static final SpotifyApi spotifyApi = new SpotifyApi.Builder()
            .setClientId(CLIENT_ID)
            .setClientSecret(CLIENT_SECRET)
            .setRedirectUri(redirectUri)
            .build();

    private static final SecureRandom RANDOM = new SecureRandom();
    /** The states of all links that were handed out and not used yet. */
    private static final Set<String> PENDING_STATES = ConcurrentHashMap.newKeySet();

    /**
     * Every link carries its own random state, which Spotify hands back after the login. Links
     * only go to the console and to logged in admins, so a known state proves that the login
     * was started by one of them.
     */
    private static AuthorizationCodeUriRequest createRequest() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        String state = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        PENDING_STATES.add(state);
        return spotifyApi.authorizationCodeUri()
                .scope("user-read-currently-playing,user-modify-playback-state,user-read-playback-state")
                .state(state)
                .show_dialog(true)
                .build();
    }

    /** Whether the state belongs to a link from this server. Every state is accepted only once. */
    public static boolean consumeState(String state) {
        return state != null && PENDING_STATES.remove(state);
    }

    public static void authorizationCodeUri_Sync() {
        final URI uri = createRequest().execute();

        browser(uri.toString());
        Console.printout("Link to authenticate: " + uri.toString(), MessageType.INFO);
    }

    public static String getAuthorizationURL() {
        return createRequest().execute().toString();
    }

    public static void authorizationCodeUri_Async() {
        try {
            final CompletableFuture<URI> uriFuture = createRequest().executeAsync();

            // Thread free to do other tasks...

            // Example Only. Never block in production code.
            final URI uri = uriFuture.join();

            System.out.println("URI: " + uri.toString());
        } catch (Exception e) {
            Console.printError("Error at AuthenticationURI", MessageType.ERROR, e);
        }
    }

    public static void main(String[] args) {
        authorizationCodeUri_Sync();
        authorizationCodeUri_Async();
    }

    public static void browser(String url) {
        try {
            if (Desktop.isDesktopSupported()) {
                Desktop desktop = Desktop.getDesktop();
                if (desktop.isSupported(Desktop.Action.BROWSE)) {
                    desktop.browse(URI.create(url));
                }
            }
        } catch (IOException | InternalError e) {
            e.printStackTrace();
        }
    }
}