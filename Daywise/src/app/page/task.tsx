import { Text, ScrollView } from "react-native";
import Taskcontent from "@/components/taskpage-content/taskcontent";
import Navfooter from "@/components/Nav_Footer/navfooter";


export default function Task(){
    return(
        <>
        <Taskcontent/>
        <Navfooter/>
        </>
    );
}